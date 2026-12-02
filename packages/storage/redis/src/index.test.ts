import { EventEmitter } from 'node:events';
import { createBame, defineGame, VersionConflictError } from '@bame/core';
import { describe, expect, it, vi } from 'vitest';
import {
	type RedisClientLike,
	type RedisSubscriberLike,
	redisRealtime,
	redisStorage,
} from './index';

function createMockRedis() {
	const kv = new Map<string, { value: string; ttl?: number }>();
	const sets = new Map<string, Set<string>>();
	const emitter = new EventEmitter();

	const publish = async (channel: string, message: string) => {
		emitter.emit('message', channel, message);
		return emitter.listenerCount('message');
	};
	const client: RedisClientLike = {
		async get(key) {
			return kv.get(key)?.value ?? null;
		},
		async mget(...keys) {
			return keys.map((k) => kv.get(k)?.value ?? null);
		},
		async smembers(key) {
			return [...(sets.get(key) ?? [])];
		},
		publish,
		async eval(_script, numKeys, ...rest) {
			const keys = rest.slice(0, numKeys).map(String);
			const argv = rest.slice(numKeys);
			const n = Number(argv[0]);
			const ttl = Number(argv[1]);
			const half = keys.length / 2;

			const expectedMap = new Map<string, number>();
			for (let i = 0; i < n; i++) {
				const base = 2 + i * 5;
				const opType = String(argv[base]);
				const col = String(argv[base + 1]);
				const id = String(argv[base + 2]);
				const expected = Number(argv[base + 3]);
				const docKey = keys[i];

				let cur = expectedMap.get(docKey);
				if (cur === undefined) {
					const raw = kv.get(docKey)?.value;
					cur = raw
						? Number((JSON.parse(raw) as { version: number }).version)
						: 0;
				}

				if (opType === 'create') {
					if (cur !== 0) return ['CONFLICT', col, id, '0', String(cur)];
					const next = JSON.parse(String(argv[base + 4])) as {
						version: number;
					};
					expectedMap.set(docKey, next.version);
				} else if (opType === 'update') {
					if (cur === 0 || cur !== expected) {
						return ['CONFLICT', col, id, String(expected), String(cur)];
					}
					const next = JSON.parse(String(argv[base + 4])) as {
						version: number;
					};
					expectedMap.set(docKey, next.version);
				} else if (opType === 'delete') {
					if (cur === 0 || cur !== expected) {
						return ['CONFLICT', col, id, String(expected), String(cur)];
					}
					expectedMap.set(docKey, 0);
				}
			}

			for (let i = 0; i < n; i++) {
				const base = 2 + i * 5;
				const opType = String(argv[base]);
				const id = String(argv[base + 2]);
				const docKey = keys[i];
				const idxKey = keys[half + i];
				if (opType === 'delete') {
					kv.delete(docKey);
					sets.get(idxKey)?.delete(id);
				} else {
					kv.set(docKey, {
						value: String(argv[base + 4]),
						ttl: ttl > 0 ? ttl : undefined,
					});
					let set = sets.get(idxKey);
					if (!set) {
						set = new Set();
						sets.set(idxKey, set);
					}
					set.add(id);
				}
			}
			return ['OK'];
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
		subscribeCalls,
		unsubscribeCalls,
		publish,
	};
}

describe('@bame/storage-redis', () => {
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
