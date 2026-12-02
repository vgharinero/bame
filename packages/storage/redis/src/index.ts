import {
	type CollectionName,
	type Doc,
	jsonClone,
	type Realtime,
	type Storage,
	type StorageOperation,
	type SubscriptionOptions,
	type Unsubscribe,
	VersionConflictError,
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

/**
 * Lua script that validates every batch operation's `expectedVersion` before
 * applying any writes, preserving atomic optimistic concurrency in Redis.
 *
 * KEYS[1..n]           = document keys (`<prefix>:<collection>:<id>`)
 * KEYS[n+1..2n]        = collection index set keys (`<prefix>:idx:<collection>`)
 * ARGV[1]              = op count `n`
 * ARGV[2]              = TTL seconds (`0` for no expiration)
 * For op i (0-based), base = 3 + i * 5:
 *   ARGV[base]     = type ('create' | 'update' | 'delete')
 *   ARGV[base + 1] = collection
 *   ARGV[base + 2] = id
 *   ARGV[base + 3] = expectedVersion (stringified number, '0' for create)
 *   ARGV[base + 4] = serialized JSON doc ('' for delete)
 */
export const REDIS_COMMIT_LUA = `
local n = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])

local expectedMap = {}
for i = 1, n do
  local base = 3 + (i - 1) * 5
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
  end
end

for i = 1, n do
  local base = 3 + (i - 1) * 5
  local opType = ARGV[base]
  local id = ARGV[base + 2]
  local docKey = KEYS[i]
  local idxKey = KEYS[n + i]
  if opType == 'delete' then
    redis.call('DEL', docKey)
    redis.call('SREM', idxKey, id)
  else
    local payload = ARGV[base + 4]
    if ttl > 0 then
      redis.call('SET', docKey, payload, 'EX', ttl)
    else
      redis.call('SET', docKey, payload)
    end
    redis.call('SADD', idxKey, id)
  end
end

return { 'OK' }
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
): Storage {
	const prefix = options.prefix ?? 'bame';
	const ttl =
		options.ttlSeconds && options.ttlSeconds > 0
			? Math.floor(options.ttlSeconds)
			: 0;
	const docKey = (collection: CollectionName, id: string) =>
		`${prefix}:${collection}:${id}`;
	const idxKey = (collection: CollectionName) => `${prefix}:idx:${collection}`;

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

		const docKeys = ops.map((op) =>
			docKey(op.collection, op.type === 'delete' ? op.id : op.doc.id),
		);
		const idxKeys = ops.map((op) => idxKey(op.collection));
		const argv: Array<string | number> = [ops.length, ttl];
		for (const op of ops) {
			const id = op.type === 'delete' ? op.id : op.doc.id;
			const expectedVersion = op.type === 'create' ? 0 : op.expectedVersion;
			const serialized = op.type === 'delete' ? '' : JSON.stringify(op.doc);
			argv.push(op.type, op.collection, id, expectedVersion, serialized);
		}

		const result = await client.eval(
			REDIS_COMMIT_LUA,
			docKeys.length + idxKeys.length,
			...docKeys,
			...idxKeys,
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

	return {
		commit,

		async get<T>(
			collection: CollectionName,
			id: string,
		): Promise<Doc<T> | null> {
			const raw = await client.get(docKey(collection, id));
			return raw ? (JSON.parse(raw) as Doc<T>) : null;
		},

		async find<T>(
			collection: CollectionName,
			where?: Partial<T>,
		): Promise<Doc<T>[]> {
			const ids = await readMembers(client, idxKey(collection));
			if (ids.length === 0) return [];
			const values = await readMany(
				client,
				ids.map((id) => docKey(collection, id)),
			);
			const results: Doc<T>[] = [];
			for (const raw of values) {
				if (!raw) continue;
				const doc = JSON.parse(raw) as Doc<T>;
				if (
					where &&
					!Object.entries(where).every(
						([k, v]) =>
							v === undefined || (doc as Record<string, unknown>)[k] === v,
					)
				) {
					continue;
				}
				results.push(doc);
			}
			return results;
		},

		create: (collection, doc) => commit([{ type: 'create', collection, doc }]),

		update: (collection, doc, expectedVersion) =>
			commit([{ type: 'update', collection, doc, expectedVersion }]),

		async delete(collection, id) {
			const existing = await this.get(collection, id);
			if (!existing) return;
			await commit([
				{ type: 'delete', collection, id, expectedVersion: existing.version },
			]);
		},
	};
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
