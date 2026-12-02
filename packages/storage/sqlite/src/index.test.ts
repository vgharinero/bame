import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBame, defineGame, VersionConflictError } from '@bame/core';
import { describe, expect, it } from 'vitest';
import { sqliteStorage } from './index';

describe('@bame/storage-sqlite', () => {
	it('persists documents to disk, reloads across instances, and enforces CAS & atomic batch rollbacks', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bame-sqlite-'));
		const file = path.join(dir, 'game.sqlite');
		try {
			const store1 = sqliteStorage({ file });
			await store1.create('matches', { id: 'm1', version: 1, score: 10 });
			await store1.create('profiles', {
				id: 'p1',
				version: 1,
				displayName: 'Alice',
			});
			await store1.close();

			const store2 = sqliteStorage({ file });
			expect(await store2.get('matches', 'm1')).toEqual({
				id: 'm1',
				version: 1,
				score: 10,
			});

			await store2.update('matches', { id: 'm1', version: 2, score: 25 }, 1);
			await expect(
				store2.update('matches', { id: 'm1', version: 3, score: 99 }, 1),
			).rejects.toThrow(VersionConflictError);

			// Atomic rollback when one operation in a multi-op commit conflicts
			await expect(
				store2.commit([
					{
						type: 'create',
						collection: 'matches',
						doc: { id: 'm2', version: 1, score: 5 },
					},
					{
						type: 'update',
						collection: 'matches',
						doc: { id: 'm1', version: 3, score: 99 },
						expectedVersion: 1,
					},
				]),
			).rejects.toThrow(VersionConflictError);

			expect(await store2.get('matches', 'm2')).toBeNull();
			expect(
				await store2.find<{ score: number }>('matches', { score: 25 }),
			).toHaveLength(1);

			await store2.delete('matches', 'm1');
			expect(await store2.get('matches', 'm1')).toBeNull();
			await store2.close();
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it('runs full Bame lobby + match lifecycle backed by :memory: SQLite', async () => {
		const game = defineGame({
			name: 'counter',
			players: 2,
			setup: () => ({ count: 0 }),
			moves: {
				inc: ({ state }) => {
					state.count += 1;
				},
			},
		});

		const storage = sqliteStorage({ file: ':memory:' });
		const bame = createBame({ games: [game], storage });
		try {
			const lobby = await bame.lobbies.create({
				userId: 'alice',
				game: 'counter',
			});
			await bame.lobbies.join({ userId: 'bob', lobbyId: lobby.id });
			const match = await bame.lobbies.start({
				userId: 'alice',
				lobbyId: lobby.id,
			});
			const res = await bame.matches.move({
				userId: 'alice',
				matchId: match.id,
				move: 'inc',
			});
			expect(res.ok).toBe(true);
			const view = await bame.matches.get(match.id, 'bob');
			expect(view?.state).toEqual({ count: 1 });
		} finally {
			await storage.close();
		}
	});
});
