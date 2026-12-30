import {
	createMatch,
	defineGame,
	type MatchQuery,
	VersionConflictError,
} from '@bame/core';
import { defineStorageContract } from '@bame/core/testing';
import { describe, expect, it } from 'vitest';
import {
	type FirestoreDocRefLike,
	type FirestoreDocumentSnapLike,
	type FirestoreLike,
	type FirestoreQueryLike,
	firestoreStorage,
} from './index';

/** Refuses what Firestore refuses: an array directly inside another. */
const checkStorable = (value: unknown, inArray = false): void => {
	if (Array.isArray(value) && inArray)
		throw new Error('3 INVALID_ARGUMENT: Nested arrays are not supported');
	if (value !== null && typeof value === 'object')
		for (const field of Object.values(value))
			checkStorable(field, Array.isArray(value));
};

let docsRead = 0;
const createMockFirestore = (
	options: { missingIndex?: boolean } = {},
): FirestoreLike => {
	const store = new Map<string, Map<string, Record<string, unknown>>>();
	const getCol = (name: string) => {
		let col = store.get(name);
		if (!col) {
			col = new Map();
			store.set(name, col);
		}
		return col;
	};

	const makeDocRef = (colName: string, id: string): FirestoreDocRefLike => ({
		async get(): Promise<FirestoreDocumentSnapLike> {
			const data = getCol(colName).get(id);
			return {
				exists: Boolean(data),
				data: () => (data ? structuredClone(data) : undefined),
			};
		},
		async set(data: Record<string, unknown>) {
			getCol(colName).set(id, structuredClone(data));
		},
		async delete() {
			getCol(colName).delete(id);
		},
	});

	type Data = Record<string, unknown>;
	type Query = {
		filters: Array<(id: string, doc: Data) => boolean>;
		orders: Array<{ field: string; sign: number }>;
		after?: unknown[];
		limit?: number;
	};
	const valueAt = (id: string, doc: Data, field: string) =>
		field === '__name__'
			? id
			: field
					.split('.')
					.reduce<unknown>((value, key) => (value as Data)?.[key], doc);
	const compare = (a: unknown, b: unknown) =>
		(a as string) < (b as string) ? -1 : Number((a as string) > (b as string));
	const makeQuery = (name: string, query: Query): FirestoreQueryLike => ({
		where: (field, op, value) =>
			makeQuery(name, {
				...query,
				filters: [
					...query.filters,
					(id, doc) => {
						const actual = valueAt(id, doc, field);
						if (op === 'array-contains')
							return Array.isArray(actual) && actual.includes(value);
						if (op === '==') return actual === value;
						return actual !== undefined && compare(actual, value) <= 0;
					},
				],
			}),
		orderBy: (field, direction) =>
			makeQuery(name, {
				...query,
				orders: [
					...query.orders,
					{ field, sign: direction === 'desc' ? -1 : 1 },
				],
			}),
		startAfter: (...after) => makeQuery(name, { ...query, after }),
		limit: (limit) => makeQuery(name, { ...query, limit }),
		async get() {
			const { filters, orders, after, limit } = query;
			if (
				options.missingIndex &&
				filters.length > 0 &&
				orders.some(({ field }) => field === 'updatedAt')
			)
				throw new Error('9 FAILED_PRECONDITION: The query requires an index');
			const found = [...getCol(name)]
				.filter(([id, doc]) => filters.every((matches) => matches(id, doc)))
				.map(([id, doc]) => ({
					doc,
					keys: orders.map(({ field }) => valueAt(id, doc, field)),
				}));
			const order = (a: unknown[], b: unknown[]) => {
				for (const [i, { sign }] of orders.entries()) {
					const result = sign * compare(a[i], b[i]);
					if (result !== 0) return result;
				}
				return 0;
			};
			const docs = found
				.filter(({ keys }) => !after || order(keys, after) > 0)
				.sort((a, b) => order(a.keys, b.keys))
				.slice(0, limit)
				.map(({ doc }) => ({
					exists: true,
					data: () => structuredClone(doc),
				}));
			if (name === 'matches') docsRead += docs.length;
			return { docs };
		},
	});

	return {
		collection: (name: string) => ({
			...makeQuery(name, { filters: [], orders: [] }),
			doc: (id: string) => makeDocRef(name, id),
		}),
		async runTransaction(updateFn) {
			return updateFn({
				get: (ref) => ref.get(),
				delete: (ref) => ref.delete(),
				set: (ref, data) => {
					checkStorable(data);
					void ref.set(data);
				},
			});
		},
	};
};

defineStorageContract({
	name: 'firestore before indexMatches()',
	storage: () => firestoreStorage(createMockFirestore()),
});
defineStorageContract({
	name: 'firestore',
	async storage() {
		const storage = firestoreStorage(createMockFirestore());
		await storage.indexMatches();
		return storage;
	},
	documentsRead: () => docsRead,
});

describe('@bame/storage-firestore', () => {
	it('keeps listing matches stored without the index, before and after indexMatches()', async () => {
		const options = { missingIndex: true };
		const db = createMockFirestore(options);
		const game = defineGame({
			name: 'old',
			players: 2,
			setup: () => ({}),
			moves: { pass: () => {} },
		});
		for (let i = 0; i < 120; i++) {
			const match = createMatch(game, { id: `m${i}`, players: ['a', 'b'] });
			await db
				.collection('matches')
				.doc(match.id)
				.set({ ...match, deadline: 5 });
		}
		const storage = firestoreStorage(db);
		const count = async (query: MatchQuery) =>
			(await storage.findMatches(query)).length;

		await expect(storage.indexMatches()).rejects.toThrow('requires an index');
		expect(await count({ userId: 'a', limit: 100 })).toBe(100);
		expect(await count({ dueBy: 5 })).toBe(120);

		options.missingIndex = false;
		expect(await storage.indexMatches()).toBe(120);
		docsRead = 0;
		expect(await count({ userId: 'a', limit: 3 })).toBe(3);
		expect(docsRead).toBe(3);
		expect(await count({ dueBy: 5 })).toBe(120);
		expect(await storage.indexMatches()).toBe(0);
	});

	it('performs CRUD and enforces expectedVersion CAS in transactions', async () => {
		const storage = firestoreStorage(createMockFirestore());

		await storage.create('lobbies', { id: 'l1', version: 1, status: 'open' });
		expect(await storage.get('lobbies', 'l1')).toEqual({
			id: 'l1',
			version: 1,
			status: 'open',
		});

		await storage.update(
			'lobbies',
			{ id: 'l1', version: 2, status: 'started' },
			1,
		);
		await expect(
			storage.update('lobbies', { id: 'l1', version: 3, status: 'started' }, 1),
		).rejects.toThrow(VersionConflictError);

		const found = await storage.find<{ status: string }>('lobbies', {
			status: 'started',
		});
		expect(found).toHaveLength(1);

		await storage.delete('lobbies', 'l1');
		expect(await storage.get('lobbies', 'l1')).toBeNull();
	});
});
