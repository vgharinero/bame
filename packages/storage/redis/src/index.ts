import {
	type CollectionName,
	type Doc,
	jsonClone,
	type MatchQuery,
	matchesQuery,
	matchesWhere,
	matchIndexEntries,
	matchQueryKey,
	type Realtime,
	type Storage,
	type StorageOperation,
	type SubscriptionOptions,
	scanMatches,
	type Unsubscribe,
	VersionConflictError,
	withDocumentWrites,
} from '@bame/core';

/**
 * Minimal structural Redis client interface compatible with `ioredis` (and
 * `node-redis` via `eval` / `mGet` / `sMembers` or a thin wrapper).
 */
export interface RedisClientLike {
	get(key: string): Promise<string | null>;
	mget?(...keys: string[]): Promise<Array<string | null>>;
	mGet?(keys: string[]): Promise<Array<string | null>>;
	smembers?(key: string): Promise<string[]>;
	sMembers?(key: string): Promise<string[]>;
	publish?(channel: string, message: string): Promise<number>;
	eval(
		script: string,
		numKeys: number,
		...keysAndArgs: Array<string | number>
	): Promise<unknown>;
}

export interface RedisSubscriberLike {
	subscribe(
		channel: string,
		listener?: (message: string, channel?: string) => void,
	): Promise<unknown> | unknown;
	unsubscribe(
		channel: string,
		listener?: (message: string, channel?: string) => void,
	): Promise<unknown> | unknown;
	on?(
		event: 'message' | 'error',
		listener: (...args: unknown[]) => void,
	): unknown;
	off?(
		event: 'message' | 'error',
		listener: (...args: unknown[]) => void,
	): unknown;
	removeListener?(
		event: 'message' | 'error',
		listener: (...args: unknown[]) => void,
	): unknown;
}

export interface RedisStorageOptions {
	/** Key prefix (default: `'bame'`). */
	prefix?: string;
	/** Optional TTL in seconds applied to stored documents (`EX`). */
	ttlSeconds?: number;
}

export interface RedisRealtimeOptions {
	publisher: Pick<RedisClientLike, 'publish'> & {
		publish(channel: string, message: string): Promise<number>;
	};
	subscriber: RedisSubscriberLike;
	/** Channel prefix (default: `'bame:rt:'`). */
	prefix?: string;
}

export interface RedisStorage extends Required<Storage> {
	/**
	 * Index the matches already stored and, from then on, let Redis filter match
	 * lists; until it has succeeded once, every list reads all matches. Call it
	 * once when no server runs a version of this package without it. Safe to
	 * repeat. A database that never held a match does not need it.
	 * Returns how many matches it indexed.
	 */
	indexMatches(): Promise<number>;
}

/**
 * Lua script that validates every batch operation's `expectedVersion` before
 * applying any writes, preserving atomic optimistic concurrency in Redis. The
 * sorted sets that list matches are kept in step by the same script.
 *
 * KEYS[1..n]           = document keys (`<prefix>:<collection>:<id>`)
 * KEYS[n+1..2n]        = collection index set keys (`<prefix>:idx:<collection>`)
 * KEYS[2n+1]           = hash of the sorted sets each match is in, by match ID
 * KEYS[2n+2]           = flag that says every stored match is in its sorted sets
 * KEYS[2n+3]           = sorted set of all matches
 * KEYS[2n+4]           = index set key of the matches collection
 * ARGV[1]              = op count `n`
 * ARGV[2]              = TTL seconds (`0` for no expiration)
 * ARGV[3]              = prefix of match document keys
 * For op i (0-based), base = 4 + i * 6:
 *   ARGV[base]     = type ('create' | 'update' | 'delete' | 'index')
 *   ARGV[base + 1] = collection
 *   ARGV[base + 2] = id
 *   ARGV[base + 3] = expectedVersion (stringified number, '0' for create)
 *   ARGV[base + 4] = serialized JSON doc ('' except for create and update)
 *   ARGV[base + 5] = JSON array of [sorted set key, score], as strings
 * 'index' only refreshes the sorted sets of an unchanged document. With a TTL,
 * every run also clears up after the two oldest matches if they have expired.
 */
export const REDIS_COMMIT_LUA = `
local n = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local entriesKey = KEYS[2 * n + 1]
local readyKey = KEYS[2 * n + 2]
local allKey = KEYS[2 * n + 3]
local matchIdsKey = KEYS[2 * n + 4]

local function leaveLists(id)
  local old = redis.call('HGET', entriesKey, id)
  if old then
    for _, entry in ipairs(cjson.decode(old)) do
      redis.call('ZREM', entry[1], id)
    end
    redis.call('HDEL', entriesKey, id)
  end
end

local expectedMap = {}
for i = 1, n do
  local base = 4 + (i - 1) * 6
  local opType = ARGV[base]
  local col = ARGV[base + 1]
  local id = ARGV[base + 2]
  local expected = tonumber(ARGV[base + 3])
  local docKey = KEYS[i]

  local cur = expectedMap[docKey]
  if cur == nil then
    local raw = redis.call('GET', docKey)
    if raw then
      local parsed = cjson.decode(raw)
      cur = tonumber(parsed.version)
    else
      cur = 0
    end
  end

  if opType == 'create' then
    if cur ~= 0 then
      return { 'CONFLICT', col, id, '0', tostring(cur) }
    end
    local parsedNext = cjson.decode(ARGV[base + 4])
    expectedMap[docKey] = tonumber(parsedNext.version)
  elseif opType == 'update' then
    if cur == 0 or cur ~= expected then
      return { 'CONFLICT', col, id, tostring(expected), tostring(cur) }
    end
    local parsedNext = cjson.decode(ARGV[base + 4])
    expectedMap[docKey] = tonumber(parsedNext.version)
  elseif opType == 'delete' then
    if cur == 0 or cur ~= expected then
      return { 'CONFLICT', col, id, tostring(expected), tostring(cur) }
    end
    expectedMap[docKey] = 0
  elseif cur ~= expected then
    return { 'CONFLICT', col, id, tostring(expected), tostring(cur) }
  end
end

for i = 1, n do
  local base = 4 + (i - 1) * 6
  local opType = ARGV[base]
  local id = ARGV[base + 2]
  local docKey = KEYS[i]
  local idxKey = KEYS[n + i]

  if ARGV[base + 1] == 'matches' then
    if opType == 'create' and redis.call('SCARD', idxKey) == 0 then
      redis.call('SET', readyKey, '1')
    end
    leaveLists(id)
    local entries = ARGV[base + 5]
    if entries ~= '[]' then
      for _, entry in ipairs(cjson.decode(entries)) do
        redis.call('ZADD', entry[1], entry[2], id)
      end
      redis.call('HSET', entriesKey, id, entries)
    end
  end

  if opType == 'delete' then
    redis.call('DEL', docKey)
    redis.call('SREM', idxKey, id)
  elseif opType ~= 'index' then
    local payload = ARGV[base + 4]
    if ttl > 0 then
      redis.call('SET', docKey, payload, 'EX', ttl)
    else
      redis.call('SET', docKey, payload)
    end
    redis.call('SADD', idxKey, id)
  end
end

if ttl > 0 then
  for _, id in ipairs(redis.call('ZRANGE', allKey, 0, 1)) do
    if redis.call('EXISTS', ARGV[3] .. id) == 0 then
      leaveLists(id)
      redis.call('SREM', matchIdsKey, id)
    end
  end
end

return { 'OK' }
`;

/** Lua script that reads one stretch of a sorted set as [id, score, id, score, ...]. */
export const REDIS_RANGE_LUA = `
return redis.call(ARGV[1], KEYS[1], ARGV[2], ARGV[3], 'WITHSCORES', 'LIMIT', 0, ARGV[4])
`;

async function readMembers(
	client: RedisClientLike,
	key: string,
): Promise<string[]> {
	if (client.smembers) return client.smembers(key);
	if (client.sMembers) return client.sMembers(key);
	throw new Error('Redis client must implement smembers() or sMembers()');
}

async function readMany(
	client: RedisClientLike,
	keys: string[],
): Promise<Array<string | null>> {
	if (keys.length === 0) return [];
	if (client.mget) return client.mget(...keys);
	if (client.mGet) return client.mGet(keys);
	return Promise.all(keys.map((k) => client.get(k)));
}

/**
 * Redis / Valkey `Storage` adapter for Bame using atomic Lua batch commits for
 * multi-instance optimistic concurrency (`expectedVersion`).
 */
export function redisStorage(
	client: RedisClientLike,
	options: RedisStorageOptions = {},
): RedisStorage {
	const prefix = options.prefix ?? 'bame';
	const ttl =
		options.ttlSeconds && options.ttlSeconds > 0
			? Math.floor(options.ttlSeconds)
			: 0;
	const docKey = (collection: CollectionName, id: string) =>
		`${prefix}:${collection}:${id}`;
	const idxKey = (collection: CollectionName) => `${prefix}:idx:${collection}`;

	const listKey = (key: string) => `${idxKey('matches')}:${key}`;
	const readyKey = listKey('ready');

	type ScriptOperation =
		| StorageOperation
		| { type: 'index'; doc: Doc<unknown> };

	/** Run the commit script, which also takes care of the match lists. */
	const run = async (ops: readonly ScriptOperation[]): Promise<void> => {
		const docKeys: string[] = [];
		const idxKeys: string[] = [];
		const argv: Array<string | number> = [
			ops.length,
			ttl,
			docKey('matches', ''),
		];
		for (const op of ops) {
			const collection = 'collection' in op ? op.collection : 'matches';
			const id = 'doc' in op ? op.doc.id : op.id;
			docKeys.push(docKey(collection, id));
			idxKeys.push(idxKey(collection));
			const expectedVersion =
				op.type === 'create'
					? 0
					: op.type === 'index'
						? op.doc.version
						: op.expectedVersion;
			const entries =
				'doc' in op && collection === 'matches'
					? matchIndexEntries(op.doc).map(({ key, at }) => [
							listKey(key),
							String(at),
						])
					: [];
			argv.push(
				op.type,
				collection,
				id,
				expectedVersion,
				op.type === 'create' || op.type === 'update'
					? JSON.stringify(op.doc)
					: '',
				JSON.stringify(entries),
			);
		}

		const result = await client.eval(
			REDIS_COMMIT_LUA,
			2 * ops.length + 4,
			...docKeys,
			...idxKeys,
			listKey('entries'),
			readyKey,
			listKey(matchQueryKey({})),
			idxKey('matches'),
			...argv,
		);

		if (Array.isArray(result) && result[0] === 'CONFLICT') {
			const collection = result[1] as CollectionName;
			const id = String(result[2]);
			const expectedVersion = Number(result[3]);
			const actualRaw = Number(result[4]);
			throw new VersionConflictError(
				collection,
				id,
				expectedVersion,
				actualRaw > 0 ? actualRaw : undefined,
			);
		}
	};

	const commit = async (
		operations: readonly StorageOperation[],
	): Promise<void> => {
		if (operations.length === 0) return;
		const ops = jsonClone(operations);
		for (const op of ops) {
			const id = op.type === 'delete' ? op.id : op.doc.id;
			if (!id) throw new Error('Document id is required');
			if (op.type !== 'delete') {
				if (!Number.isSafeInteger(op.doc.version) || op.doc.version < 1) {
					throw new Error('Invalid document version');
				}
			}
		}
		await run(ops);
	};

	const readDocs = async <T>(
		collection: CollectionName,
		ids: readonly string[],
	): Promise<Array<Doc<T> | null>> =>
		(
			await readMany(
				client,
				ids.map((id) => docKey(collection, id)),
			)
		).map((raw) => (raw ? (JSON.parse(raw) as Doc<T>) : null));

	const find = async <T>(
		collection: CollectionName,
		where?: Partial<T>,
	): Promise<Doc<T>[]> =>
		(
			await readDocs<T>(
				collection,
				await readMembers(client, idxKey(collection)),
			)
		).filter((doc): doc is Doc<T> => doc !== null && matchesWhere(doc, where));

	const findIndexed = async <T>(query: MatchQuery): Promise<Doc<T>[]> => {
		const { dueBy, limit = Number.POSITIVE_INFINITY } = query;
		const newestFirst = dueBy === undefined;
		const found: Doc<T>[] = [];
		let { after } = query;
		// How many matches already returned have the same score as the last one.
		let repeated = after ? 1 : 0;
		while (found.length < limit) {
			const wanted = Math.min(limit - found.length, 500);
			const count = wanted + repeated;
			const reply = (await client.eval(
				REDIS_RANGE_LUA,
				1,
				listKey(matchQueryKey(query)),
				newestFirst ? 'ZREVRANGEBYSCORE' : 'ZRANGEBYSCORE',
				after?.at ?? (newestFirst ? '+inf' : '-inf'),
				dueBy ?? '-inf',
				count,
			)) as string[];
			const range = Array.from({ length: reply.length / 2 }, (_, i) => ({
				id: reply[2 * i],
				at: Number(reply[2 * i + 1]),
			}));
			const fresh = range.filter(
				({ id, at }) =>
					!after ||
					at !== after.at ||
					(newestFirst ? id < after.id : id > after.id),
			);
			const next = fresh.slice(0, wanted);
			// It may have expired or changed since the range was read.
			for (const doc of await readDocs<T>(
				'matches',
				next.map(({ id }) => id),
			))
				if (doc && matchesQuery(doc, query)) found.push(doc);
			if (range.length < count && next.length === fresh.length) break;
			after = next.at(-1) ?? after;
			repeated = next.length > 0 ? 1 : 2 * count;
		}
		return found;
	};

	let indexed = false;
	const isIndexed = async () => {
		indexed ||= (await client.get(readyKey)) !== null;
		return indexed;
	};

	return withDocumentWrites<RedisStorage>({
		commit,
		find,

		async get<T>(
			collection: CollectionName,
			id: string,
		): Promise<Doc<T> | null> {
			const raw = await client.get(docKey(collection, id));
			return raw ? (JSON.parse(raw) as Doc<T>) : null;
		},

		findMatches: async <T>(query: MatchQuery): Promise<Doc<T>[]> =>
			(await isIndexed())
				? findIndexed<T>(query)
				: scanMatches<T>({ find }, query),

		async indexMatches() {
			const ids = await readMembers(client, idxKey('matches'));
			let indexedCount = 0;
			for (let i = 0; i < ids.length; i += 100) {
				const docs = await readDocs<unknown>('matches', ids.slice(i, i + 100));
				await Promise.all(
					docs.map(async (doc) => {
						if (!doc) return;
						try {
							await run([{ type: 'index', doc }]);
							indexedCount += 1;
						} catch (error) {
							// Whoever has just written it has indexed it too.
							if (!(error instanceof VersionConflictError)) throw error;
						}
					}),
				);
			}
			await client.eval("redis.call('SET', KEYS[1], '1')", 1, readyKey);
			return indexedCount;
		},
	});
}

/**
 * Redis / Valkey `Realtime` pub/sub adapter with reference-counted channel
 * subscriptions compatible with `ioredis` and `node-redis`.
 */
export function redisRealtime(options: RedisRealtimeOptions): Realtime {
	const { publisher, subscriber } = options;
	const prefix = options.prefix ?? 'bame:rt:';

	interface Entry {
		callbacks: Set<(message: unknown) => void | Promise<void>>;
		readyWaiters: Array<() => void | Promise<void>>;
		errorListeners: Set<(error: unknown) => void>;
		subscribed: boolean;
		nodeRedisListener?: (message: string) => void;
	}

	const entries = new Map<string, Entry>();

	const dispatch = (fullChannel: string, rawMessage: string) => {
		const entry = entries.get(fullChannel);
		if (!entry) return;
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawMessage);
		} catch {
			parsed = rawMessage;
		}
		for (const cb of entry.callbacks) {
			void Promise.resolve(cb(structuredClone(parsed))).catch((err) => {
				for (const onErr of entry.errorListeners) onErr(err);
			});
		}
	};

	const usesEventEmitter = typeof subscriber.on === 'function';
	if (usesEventEmitter && subscriber.on) {
		subscriber.on('message', (channelArg, messageArg) => {
			if (typeof channelArg === 'string' && typeof messageArg === 'string') {
				dispatch(channelArg, messageArg);
			}
		});
		subscriber.on('error', (err) => {
			for (const entry of entries.values()) {
				for (const onErr of entry.errorListeners) onErr(err);
			}
		});
	}

	return {
		async publish<TPayload = unknown>(
			channel: string,
			message: TPayload,
		): Promise<void> {
			await publisher.publish(`${prefix}${channel}`, JSON.stringify(message));
		},

		subscribe<TPayload = unknown>(
			channel: string,
			callback: (message: TPayload) => void | Promise<void>,
			subOptions?: SubscriptionOptions,
		): Unsubscribe {
			const fullChannel = `${prefix}${channel}`;
			let entry = entries.get(fullChannel);
			const wrapped = callback as (message: unknown) => void | Promise<void>;

			if (!entry) {
				entry = {
					callbacks: new Set([wrapped]),
					readyWaiters: subOptions?.onReady ? [subOptions.onReady] : [],
					errorListeners: new Set(
						subOptions?.onError ? [subOptions.onError] : [],
					),
					subscribed: false,
				};
				entries.set(fullChannel, entry);

				const nodeRedisListener = usesEventEmitter
					? undefined
					: (msg: string) => dispatch(fullChannel, msg);
				entry.nodeRedisListener = nodeRedisListener;

				void Promise.resolve(
					nodeRedisListener
						? subscriber.subscribe(fullChannel, nodeRedisListener)
						: subscriber.subscribe(fullChannel),
				)
					.then(() => {
						const active = entries.get(fullChannel);
						if (!active) return;
						active.subscribed = true;
						for (const onReady of active.readyWaiters.splice(0)) {
							void onReady();
						}
					})
					.catch((err) => {
						subOptions?.onError?.(err);
					});
			} else {
				entry.callbacks.add(wrapped);
				if (subOptions?.onError) entry.errorListeners.add(subOptions.onError);
				if (entry.subscribed) {
					void subOptions?.onReady?.();
				} else if (subOptions?.onReady) {
					entry.readyWaiters.push(subOptions.onReady);
				}
			}

			return () => {
				const active = entries.get(fullChannel);
				if (!active) return;
				active.callbacks.delete(wrapped);
				if (subOptions?.onError) {
					active.errorListeners.delete(subOptions.onError);
				}
				if (active.callbacks.size === 0) {
					entries.delete(fullChannel);
					void Promise.resolve(
						active.nodeRedisListener
							? subscriber.unsubscribe(fullChannel, active.nodeRedisListener)
							: subscriber.unsubscribe(fullChannel),
					).catch(() => {
						// Best-effort cleanup.
					});
				}
			};
		},
	};
}
