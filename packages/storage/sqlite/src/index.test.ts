import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import {
	createBame,
	createMatch,
	defineGame,
	VersionConflictError,
} from '@bame/core';
import { defineStorageContract } from '@bame/core/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { type SqliteDatabaseLike, sqliteStorage } from './index';

let rowsRead = 0;
/** A database that counts the rows its queries return. */
const countingDatabase = (): SqliteDatabaseLike => {
	const db = new DatabaseSync(':memory:');
	return {
		exec: (sql) => db.exec(sql),
		prepare(sql) {
			const statement = db.prepare(sql);
			return {
				get: (...params) => statement.get(...params),
				run: (...params) => statement.run(...params),
				all(...params) {
					const rows = statement.all(...params);
					rowsRead += rows.length;
					return rows;
				},
			};
		},
		close: () => db.close(),
	};
};
const contractDb = countingDatabase();
const contractStorage = sqliteStorage({ database: contractDb });
afterAll(() => contractDb.close?.());
defineStorageContract({
	name: 'sqlite',
	storage: () => contractStorage,
	documentsRead: () => rowsRead,
});

describe('@bame/storage-sqlite', () => {
	it('waits for another process that is writing when it opens the file', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bame-sqlite-'));
		const file = path.join(dir, 'game.sqlite');
		const writer = new Worker(
			`const { DatabaseSync } = require('node:sqlite');
			const { parentPort, workerData } = require('node:worker_threads');
			const db = new DatabaseSync(workerData);
			db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE; CREATE TABLE other (a)');
			parentPort.postMessage('writing');
			setTimeout(() => { db.exec('COMMIT'); db.close(); }, 100);`,
			{ eval: true, workerData: file },
		);
		try {
			await once(writer, 'message');
			const storage = sqliteStorage({ file });
			expect(await storage.find('matches')).toEqual([]);
			await storage.close();
			await once(writer, 'exit');
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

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

	it('indexes matches stored by a version without the index when it opens', async () => {
		const game = defineGame({
			name: 'old',
			players: 2,
			setup: () => ({}),
			moves: { pass: () => {} },
		});
		const stored = (id: string, version: number) => ({
			...createMatch(game, { id, players: ['a', 'b'] }),
			version,
			deadline: 1000 + version,
		});
		const database = new DatabaseSync(':memory:');
		// The table and the writes of the previous version.
		database.exec(`CREATE TABLE bame_docs (
			collection TEXT NOT NULL, id TEXT NOT NULL,
			version INTEGER NOT NULL, data TEXT NOT NULL,
			PRIMARY KEY (collection, id)
		)`);
		const write = (id: string, version: number) =>
			database
				.prepare(`INSERT OR REPLACE INTO bame_docs VALUES ('matches', ?, ?, ?)`)
				.run(id, version, JSON.stringify(stored(id, version)));
		for (let i = 0; i < 450; i++) write(`m${i}`, 1);
		const due = async (dueBy: number) =>
			(await sqliteStorage({ database }).findMatches({ dueBy })).length;
		expect(await due(1001)).toBe(450);
		write('m7', 2);
		expect(await due(1001)).toBe(449);
		expect(await due(1002)).toBe(450);
		database.close();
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
