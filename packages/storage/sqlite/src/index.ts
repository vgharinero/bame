import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
	type CollectionName,
	type Doc,
	jsonClone,
	type MatchQuery,
	matchesWhere,
	matchIndexEntries,
	matchQueryKey,
	type Storage,
	type StorageOperation,
	validateBatch,
	withDocumentWrites,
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

export interface SqliteStorage extends Required<Storage> {
	close(): Promise<void>;
}

const VALID_TABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const SQLITE_BUSY = 5;

/** SQLite ignores `busy_timeout` when it switches to WAL, so wait for other connections here. */
function enableWal(db: SqliteDatabaseLike, timeoutMs: number): void {
	const end = Date.now() + timeoutMs;
	for (;;) {
		try {
			db.exec('PRAGMA journal_mode = WAL');
			return;
		} catch (error) {
			const { errcode } = error as { errcode?: number };
			if (errcode !== SQLITE_BUSY || Date.now() >= end) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
		}
	}
}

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
		enableWal(db, busyTimeoutMs);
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
	const indexName = `${tableName}_match_index`;
	db.exec(`
		CREATE TABLE IF NOT EXISTS ${indexName} (
			key TEXT NOT NULL,
			at INTEGER NOT NULL,
			id TEXT NOT NULL,
			version INTEGER NOT NULL,
			PRIMARY KEY (key, at, id)
		) WITHOUT ROWID;
		CREATE INDEX IF NOT EXISTS ${indexName}_id ON ${indexName} (id, version);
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

	const insertEntryStmt = db.prepare(
		`INSERT INTO ${indexName} (key, at, id, version) VALUES (?, ?, ?, ?)`,
	);
	const deleteEntriesStmt = db.prepare(`DELETE FROM ${indexName} WHERE id = ?`);
	const list = (order: 'ASC' | 'DESC', past: '<' | '>') =>
		db.prepare(`
			SELECT d.data FROM ${indexName} i
			JOIN ${tableName} d
				ON d.collection = 'matches' AND d.id = i.id AND d.version = i.version
			WHERE i.key = ? AND i.at <= ? AND (i.at, i.id) ${past} (?, ?)
			ORDER BY i.at ${order}, i.id ${order}
			LIMIT ?
		`);
	const newestFirstStmt = list('DESC', '<');
	const soonestFirstStmt = list('ASC', '>');
	const unindexedStmt = db.prepare(`
		SELECT id, data FROM ${tableName} d
		WHERE collection = 'matches' AND id > ? AND NOT EXISTS (
			SELECT 1 FROM ${indexName} i WHERE i.id = d.id AND i.version = d.version
		)
		ORDER BY id LIMIT 200
	`);

	let closed = false;

	const indexMatch = (id: string, doc: Doc<unknown> | null) => {
		deleteEntriesStmt.run(id);
		if (!doc) return;
		for (const { key, at } of matchIndexEntries(doc))
			insertEntryStmt.run(key, at, id, doc.version);
	};

	const parseRow = <T>(row: unknown): Doc<T> | null => {
		if (!row || typeof row !== 'object') return null;
		const raw = (row as { data?: unknown }).data;
		if (typeof raw !== 'string') return null;
		return JSON.parse(raw) as Doc<T>;
	};

	const transaction = (work: () => void) => {
		db.exec('BEGIN IMMEDIATE');
		try {
			work();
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

	// Matches stored by a version of this package that did not index them.
	let indexedUpTo = '';
	while (unindexedStmt.all(indexedUpTo).length > 0)
		transaction(() => {
			for (const row of unindexedStmt.all(indexedUpTo)) {
				const { id } = row as { id: string };
				indexMatch(id, parseRow(row));
				indexedUpTo = id;
			}
		});

	const commit = async (
		operations: readonly StorageOperation[],
	): Promise<void> => {
		if (closed) throw new Error('Storage is closed');
		if (operations.length === 0) return;

		const ops = jsonClone(operations);
		transaction(() => {
			const existing = ops.map((op) => {
				const id = op.type === 'delete' ? op.id : op.doc.id;
				return parseRow(selectOneStmt.get(op.collection, id));
			});
			validateBatch(ops, existing);

			for (const op of ops) {
				if (op.type === 'delete') {
					deleteStmt.run(op.collection, op.id);
					if (op.collection === 'matches') indexMatch(op.id, null);
				} else {
					upsertStmt.run(
						op.collection,
						op.doc.id,
						op.doc.version,
						JSON.stringify(op.doc),
					);
					if (op.collection === 'matches') indexMatch(op.doc.id, op.doc);
				}
			}
		});
	};

	return withDocumentWrites({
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
				if (!matchesWhere(doc, where)) continue;
				results.push(doc);
			}
			return results;
		},

		async findMatches<T>(query: MatchQuery): Promise<Doc<T>[]> {
			if (closed) throw new Error('Storage is closed');
			const { dueBy, after, limit = -1 } = query;
			const [statement, latest, start] =
				dueBy === undefined
					? [
							newestFirstStmt,
							Number.POSITIVE_INFINITY,
							Number.POSITIVE_INFINITY,
						]
					: [soonestFirstStmt, dueBy, Number.NEGATIVE_INFINITY];
			return statement
				.all(
					matchQueryKey(query),
					latest,
					after?.at ?? start,
					after?.id ?? '',
					limit,
				)
				.map((row) => parseRow<T>(row) as Doc<T>);
		},

		async close() {
			if (closed) return;
			closed = true;
			if (ownsDb) db.close?.();
		},
	});
}
