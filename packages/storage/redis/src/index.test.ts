import { EventEmitter } from 'node:events';
import {
	createBame,
	createMatch,
	defineGame,
	type MatchQuery,
	VersionConflictError,
} from '@bame/core';
import { defineStorageContract } from '@bame/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
	REDIS_COMMIT_LUA,
	REDIS_RANGE_LUA,
	type RedisClientLike,
	type RedisSubscriberLike,
	redisRealtime,
	redisStorage,
} from './index';

let docsRead = 0;

/** Redis with a JavaScript version of the adapter's Lua scripts. */
function createMockRedis() {
	const kv = new Map<string, { value: string; ttl?: number }>();
	const sets = new Map<string, Set<string>>();
	const zsets = new Map<string, Map<string, number>>();
	const hashes = new Map<string, Map<string, string>>();
	const emitter = new EventEmitter();
	const at = <T>(map: Map<string, T>, key: string, empty: () => T): T => {
		const value = map.get(key) ?? empty();
		map.set(key, value);
		return value;
	};
	const set = (key: string) => at(sets, key, () => new Set<string>());
	const zset = (key: string) => at(zsets, key, () => new Map<string, number>());
	const inOrder = (key: string) =>
		[...zset(key)].sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1));

	const publish = async (channel: string, message: string) => {
		emitter.emit('message', channel, message);
		return emitter.listenerCount('message');
	};
	const range = ([key]: string[], [command, from, to, count]: string[]) => {
		const score = (text: string) => Number(text.replace('inf', 'Infinity'));
		const reverse = command === 'ZREVRANGEBYSCORE';
		const [min, max] = (reverse ? [to, from] : [from, to]).map(score);
		const found = inOrder(key).filter(([, x]) => x >= min && x <= max);
		return (reverse ? found.reverse() : found)
			.slice(0, Number(count))
			.flatMap(([id, x]) => [id, String(x)]);
	};
	const commit = (keys: string[], argv: string[]) => {
		const [n, ttl] = argv.map(Number);
		const [entriesKey, readyKey, allKey, matchIdsKey] = keys.slice(2 * n);
		const entries = at(hashes, entriesKey, () => new Map<string, string>());
		const leaveLists = (id: string) => {
			for (const [key] of JSON.parse(entries.get(id) ?? '[]'))
				zset(key).delete(id);
			entries.delete(id);
		};
		const ops = Array.from({ length: n }, (_, i) => {
			const [type, collection, id, expected, doc, lists] = argv.slice(
				3 + i * 6,
				9 + i * 6,
			);
			const [key, idxKey] = [keys[i], keys[n + i]];
			return { type, collection, id, expected, doc, lists, key, idxKey };
		});
		for (const { collection, id, expected, key, type } of ops) {
			const raw = kv.get(key)?.value;
			const current = raw
				? (JSON.parse(raw) as { version: number }).version
				: 0;
			if (current !== Number(expected) || (type !== 'create' && current === 0))
				return ['CONFLICT', collection, id, expected, String(current)];
		}
		for (const { type, collection, id, doc, lists, key, idxKey } of ops) {
			if (collection === 'matches') {
				if (type === 'create' && set(idxKey).size === 0)
					kv.set(readyKey, { value: '1' });
				leaveLists(id);
				for (const [list, score] of JSON.parse(lists))
					zset(list).set(id, Number(score));
				if (lists !== '[]') entries.set(id, lists);
			}
			if (type === 'delete') {
				kv.delete(key);
				set(idxKey).delete(id);
			} else if (type !== 'index') {
				kv.set(key, { value: doc, ttl: ttl > 0 ? ttl : undefined });
				set(idxKey).add(id);
			}
		}
		if (ttl > 0)
			for (const [id] of inOrder(allKey).slice(0, 2))
				if (!kv.has(argv[2] + id)) {
					leaveLists(id);
					set(matchIdsKey).delete(id);
				}
		return ['OK'];
	};
	const client: RedisClientLike = {
		async get(key) {
			return kv.get(key)?.value ?? null;
		},
		async mget(...keys) {
			docsRead += keys.length;
			return keys.map((k) => kv.get(k)?.value ?? null);
		},
		async smembers(key) {
			return [...set(key)];
		},
		publish,
		async eval(script, numKeys, ...rest) {
			const keys = rest.slice(0, numKeys).map(String);
			const argv = rest.slice(numKeys).map(String);
			if (script === REDIS_COMMIT_LUA) return commit(keys, argv);
			if (script === REDIS_RANGE_LUA) return range(keys, argv);
			kv.set(keys[0], { value: '1' });
			return null;
		},
	};

	const activeChannels = new Set<string>();
	const subscribeCalls: string[] = [];
	const unsubscribeCalls: string[] = [];

	const subscriber: RedisSubscriberLike = {
		async subscribe(channel) {
			activeChannels.add(channel);
			subscribeCalls.push(channel);
		},
		async unsubscribe(channel) {
			activeChannels.delete(channel);
			unsubscribeCalls.push(channel);
		},
		on(event, listener) {
			emitter.on(event, listener);
		},
	};

	return {
		client,
		subscriber,
		kv,
		sets,
		zsets,
		subscribeCalls,
		unsubscribeCalls,
		publish,
	};
}

defineStorageContract({
	name: 'redis',
	storage: () => redisStorage(createMockRedis().client),
	documentsRead: () => docsRead,
});

const old = defineGame({
	name: 'old',
	players: 2,
	setup: () => ({}),
	moves: { pass: () => {} },
});
const oldMatch = (id: string) => ({
	...createMatch(old, { id, players: ['a', 'b'] }),
	deadline: 5,
});

describe('@bame/storage-redis', () => {
	it('keeps listing matches stored without the index, before and after indexMatches()', async () => {
		const { client, kv, sets } = createMockRedis();
		const ids = Array.from({ length: 120 }, (_, i) => `m${i}`);
		sets.set('bame:idx:matches', new Set(ids));
		for (const id of ids)
			kv.set(`bame:matches:${id}`, { value: JSON.stringify(oldMatch(id)) });
		const storage = redisStorage(client);
		await storage.create('matches', oldMatch('new'));
		const count = async (query: MatchQuery) =>
			(await storage.findMatches(query)).length;

		expect(await count({ userId: 'a', limit: 100 })).toBe(100);
		expect(await count({ dueBy: 5 })).toBe(121);

		expect(await storage.indexMatches()).toBe(121);
		docsRead = 0;
		expect(await count({ userId: 'a', limit: 3 })).toBe(3);
		expect(docsRead).toBe(3);
		expect(await count({ dueBy: 5 })).toBe(121);
	});

	it('fills pages past expired matches and clears up after them', async () => {
		const { client, kv, sets, zsets } = createMockRedis();
		const storage = redisStorage(client, { ttlSeconds: 60 });
		for (let i = 0; i < 8; i++)
			await storage.create('matches', { ...oldMatch(`m${i}`), updatedAt: i });
		for (const i of [0, 1, 5, 6]) kv.delete(`bame:matches:m${i}`);

		const page = await storage.findMatches({ userId: 'a', limit: 3 });
		expect(page.map(({ id }) => id)).toEqual(['m7', 'm4', 'm3']);

		await storage.create('profiles', { id: 'p', version: 1 });
		expect(sets.get('bame:idx:matches')?.size).toBe(6);
		for (const list of zsets.values()) expect(list.has('m0')).toBe(false);
	});

	it('enforces atomic batch CAS, TTLs, find filtering, and deletion', async () => {
		const mock = createMockRedis();
		const storage = redisStorage(mock.client, {
			prefix: 'test',
			ttlSeconds: 3600,
		});

		await storage.create('matches', { id: 'm1', version: 1, game: 'catan' });
		expect(mock.kv.get('test:matches:m1')?.ttl).toBe(3600);

		await storage.update('matches', { id: 'm1', version: 2, game: 'catan' }, 1);
		await expect(
			storage.update('matches', { id: 'm1', version: 3, game: 'catan' }, 1),
		).rejects.toThrow(VersionConflictError);

		// Multi-op batch rolls back cleanly on conflict
		await expect(
			storage.commit([
				{
					type: 'create',
					collection: 'profiles',
					doc: { id: 'p1', version: 1, displayName: 'Alice' },
				},
				{
					type: 'update',
					collection: 'matches',
					doc: { id: 'm1', version: 3, game: 'catan' },
					expectedVersion: 1,
				},
			]),
		).rejects.toThrow(VersionConflictError);
		expect(await storage.get('profiles', 'p1')).toBeNull();

		expect(
			await storage.find<{ game: string }>('matches', { game: 'catan' }),
		).toHaveLength(1);
		await storage.delete('matches', 'm1');
		expect(await storage.get('matches', 'm1')).toBeNull();
	});

	it('publishes and ref-counts Realtime subscriptions cleanly across multiple listeners', async () => {
		const mock = createMockRedis();
		const realtime = redisRealtime({
			publisher: { publish: mock.publish },
			subscriber: mock.subscriber,
		});

		const got1: unknown[] = [];
		const got2: unknown[] = [];
		const ready1 = vi.fn();
		const ready2 = vi.fn();

		const unsub1 = realtime.subscribe(
			'match:1',
			(msg) => {
				got1.push(msg);
			},
			{ onReady: ready1 },
		);
		const unsub2 = realtime.subscribe(
			'match:1',
			(msg) => {
				got2.push(msg);
			},
			{ onReady: ready2 },
		);

		await Promise.resolve();
		await Promise.resolve();
		expect(mock.subscribeCalls).toEqual(['bame:rt:match:1']);
		expect(ready1).toHaveBeenCalledTimes(1);
		expect(ready2).toHaveBeenCalledTimes(1);

		await realtime.publish('match:1', { version: 2 });
		expect(got1).toEqual([{ version: 2 }]);
		expect(got2).toEqual([{ version: 2 }]);

		unsub1();
		expect(mock.unsubscribeCalls).toEqual([]);
		unsub2();
		expect(mock.unsubscribeCalls).toEqual(['bame:rt:match:1']);
	});

	it('integrates cleanly with createBame()', async () => {
		const mock = createMockRedis();
		const game = defineGame({
			name: 'nim',
			players: 2,
			setup: () => ({ sticks: 5 }),
			moves: {
				take: ({ state }, n: number) => {
					state.sticks -= n;
				},
			},
		});
		const bame = createBame({
			games: [game],
			storage: redisStorage(mock.client),
			realtime: redisRealtime({
				publisher: { publish: mock.publish },
				subscriber: mock.subscriber,
			}),
		});

		const lobby = await bame.lobbies.create({ userId: 'a', game: 'nim' });
		await bame.lobbies.join({ userId: 'b', lobbyId: lobby.id });
		const match = await bame.lobbies.start({ userId: 'a', lobbyId: lobby.id });
		const res = await bame.matches.move({
			userId: 'a',
			matchId: match.id,
			move: 'take',
			args: [2],
		});
		expect(res.ok).toBe(true);
	});
});
