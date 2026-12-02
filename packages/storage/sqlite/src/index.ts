import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
	type CollectionName,
	type Doc,
	jsonClone,
	type Storage,
	type StorageOperation,
	validateBatch,
} from '@bame/core';

export interface SqliteStatementLike {
	get(...params: SQLInputValue[]): unknown;
	all(...params: SQLInputValue[]): unknown[];
	run(...params: SQLInputValue[]): unknown;
}

/**
 * Minimal synchronous SQLite database interface compatible with Node's built-in
 * `node:sqlite` `DatabaseSync` as well as `better-sqlite3`.
 */
export interface SqliteDatabaseLike {
	exec(sql: string): unknown;
	prepare(sql: string): SqliteStatementLike;
	close?(): void;
}

export interface SqliteStorageOptions {
	/** File path (or `':memory:'`) opened via `node:sqlite` `DatabaseSync`. */
	file?: string;
	/** Existing `DatabaseSync` / `better-sqlite3` instance to reuse. */
	database?: SqliteDatabaseLike;
	/** SQL table name (default: `'bame_docs'`). */
	tableName?: string;
	/** Enable WAL journal mode for file-backed databases (default: `true`). */
	wal?: boolean;
	/** Busy timeout in ms when waiting on concurrent locks (default: `5000`). */
	busyTimeoutMs?: number;
}

export interface SqliteStorage extends Storage {
	close(): Promise<void>;
}

const VALID_TABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * SQLite Storage adapter for Bame with ACID `BEGIN IMMEDIATE` transactions and
 * optimistic concurrency (`expectedVersion`). Uses `node:sqlite` with zero
 * native addon dependencies on Node >= 22.5.
 */
export function sqliteStorage(options: SqliteStorageOptions): SqliteStorage {
	const tableName = options.tableName ?? 'bame_docs';
	if (!VALID_TABLE_NAME.test(tableName)) {
		throw new Error(`Invalid SQLite table name: ${tableName}`);
	}

	let db: SqliteDatabaseLike;
	let ownsDb = false;

	if (options.database) {
		db = options.database;
	} else {
		const file = options.file;
		if (!file) {
			throw new Error('sqliteStorage requires either `file` or `database`');
		}
		if (file !== ':memory:') {
			fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
		}
		db = new DatabaseSync(file);
		ownsDb = true;
	}

	const busyTimeoutMs = options.busyTimeoutMs ?? 5000;
	if (Number.isSafeInteger(busyTimeoutMs) && busyTimeoutMs > 0) {
		db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
	}
	if ((options.wal ?? true) && options.file && options.file !== ':memory:') {
		db.exec('PRAGMA journal_mode = WAL');
	}

	db.exec(`
		CREATE TABLE IF NOT EXISTS ${tableName} (
			collection TEXT NOT NULL,
			id TEXT NOT NULL,
			version INTEGER NOT NULL,
			data TEXT NOT NULL,
			PRIMARY KEY (collection, id)
		)
	`);

	const selectOneStmt = db.prepare(
		`SELECT data FROM ${tableName} WHERE collection = ? AND id = ?`,
	);
	const selectAllStmt = db.prepare(
		`SELECT data FROM ${tableName} WHERE collection = ?`,
	);
	const upsertStmt = db.prepare(`
		INSERT INTO ${tableName} (collection, id, version, data)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(collection, id) DO UPDATE SET
			version = excluded.version,
			data = excluded.data
	`);
	const deleteStmt = db.prepare(
		`DELETE FROM ${tableName} WHERE collection = ? AND id = ?`,
	);

	let closed = false;

	const parseRow = <T>(row: unknown): Doc<T> | null => {
		if (!row || typeof row !== 'object') return null;
		const raw = (row as { data?: unknown }).data;
		if (typeof raw !== 'string') return null;
		return JSON.parse(raw) as Doc<T>;
	};

	const commit = async (
		operations: readonly StorageOperation[],
	): Promise<void> => {
		if (closed) throw new Error('Storage is closed');
		if (operations.length === 0) return;

		const ops = jsonClone(operations);
		db.exec('BEGIN IMMEDIATE');
		try {
			const existing = ops.map((op) => {
				const id = op.type === 'delete' ? op.id : op.doc.id;
				return parseRow(selectOneStmt.get(op.collection, id));
			});
			validateBatch(ops, existing);

			for (const op of ops) {
				if (op.type === 'delete') {
					deleteStmt.run(op.collection, op.id);
				} else {
					upsertStmt.run(
						op.collection,
						op.doc.id,
						op.doc.version,
						JSON.stringify(op.doc),
					);
				}
			}
			db.exec('COMMIT');
		} catch (error) {
			try {
				db.exec('ROLLBACK');
			} catch {
				// Ignore rollback failure when transaction already aborted.
			}
			throw error;
		}
	};

	return {
		commit,

		async get<T>(
			collection: CollectionName,
			id: string,
		): Promise<Doc<T> | null> {
			if (closed) throw new Error('Storage is closed');
			return parseRow<T>(selectOneStmt.get(collection, id));
		},

		async find<T>(
			collection: CollectionName,
			where?: Partial<T>,
		): Promise<Doc<T>[]> {
			if (closed) throw new Error('Storage is closed');
			const rows = selectAllStmt.all(collection);
			const results: Doc<T>[] = [];
			for (const row of rows) {
				const doc = parseRow<T>(row);
				if (!doc) continue;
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
			if (closed) throw new Error('Storage is closed');
			const existing = parseRow(selectOneStmt.get(collection, id));
			if (!existing) return;
			await commit([
				{ type: 'delete', collection, id, expectedVersion: existing.version },
			]);
		},

		async close() {
			if (closed) return;
			closed = true;
			if (ownsDb) db.close?.();
		},
	};
}
