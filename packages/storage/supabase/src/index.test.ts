import {
	controllerOf,
	createMatch,
	defineGame,
	isAwaitingPlayer,
	type Match,
	type StorageOperation,
	VersionConflictError,
} from '@bame/core';
import { defineStorageContract } from '@bame/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
	createSupabaseUserResolver,
	extractBearerToken,
	type SupabaseClientLike,
	type SupabaseSelectLike,
	supabaseRealtime,
	supabaseStorage,
} from './index';

type Row = { id: string; version: number; data: unknown };

let rowsRead = 0;
/** Supabase with a JavaScript version of the generated `match_*` columns. */
const createMockSupabase = (
	options: { withoutColumns?: boolean } = {},
): SupabaseClientLike => {
	const tables = new Map<string, Map<string, Row>>();
	const channels = new Map<
		string,
		Array<(payload: { payload: unknown }) => void>
	>();

	const getTable = (name: string) => {
		let t = tables.get(name);
		if (!t) {
			t = new Map();
			tables.set(name, t);
		}
		return t;
	};

	const columnOf = (row: Row, column: string): unknown => {
		if (column.startsWith('match_') && options.withoutColumns)
			throw Object.assign(
				new Error(`column matches.${column} does not exist`),
				{
					code: '42703',
				},
			);
		const match = row.data as Match;
		const usersWhere = (included: (playerId: string) => boolean) =>
			match.players
				.filter(({ id }) => included(id))
				.map(({ id }) => controllerOf(match, id));
		switch (column) {
			case 'match_users':
				return usersWhere(() => true);
			case 'match_awaited':
				return usersWhere((id) => isAwaitingPlayer(match, id));
			case 'match_updated_at':
				return match.updatedAt;
			case 'match_deadline':
				return match.status === 'active' ? match.deadline : undefined;
			case 'match_status':
				return match.status;
			case 'match_game':
				return match.game;
			default:
				return row[column as 'id' | 'version'];
		}
	};
	const compare = (a: unknown, b: unknown) =>
		(a as string) < (b as string) ? -1 : Number((a as string) > (b as string));
	interface Select {
		filters?: Array<(row: Row) => boolean>;
		orders?: Array<{ column: string; sign: number }>;
		limit?: number;
	}
	const select = (table: string, query: Select): SupabaseSelectLike => {
		const { filters = [], orders = [], limit = 1000 } = query;
		const where = (filter: (row: Row) => boolean) =>
			select(table, { ...query, filters: [...filters, filter] });
		const run = () => {
			try {
				const data = [...getTable(table).values()]
					.filter((row) => filters.every((filter) => filter(row)))
					.sort((a, b) => {
						for (const { column, sign } of orders) {
							const order = compare(columnOf(a, column), columnOf(b, column));
							if (order !== 0) return sign * order;
						}
						return 0;
					})
					.slice(0, Math.min(limit, 1000));
				if (table === 'matches') rowsRead += data.length;
				return { data, error: null };
			} catch (error) {
				return { data: null, error: error as Error & { code?: string } };
			}
		};
		return {
			// biome-ignore lint/suspicious/noThenProperty: mock Supabase PromiseLike query builder
			then: (onfulfilled) => Promise.resolve(run()).then(onfulfilled),
			maybeSingle: async () => {
				const { data, error } = run();
				return { data: data?.[0] ?? null, error };
			},
			eq: (column, value) => where((row) => columnOf(row, column) === value),
			gt: (column, value) =>
				where((row) => compare(columnOf(row, column), value) > 0),
			gte: (column, value) =>
				where((row) => compare(columnOf(row, column), value) >= 0),
			lte: (column, value) =>
				where((row) => {
					const actual = columnOf(row, column);
					return actual !== undefined && compare(actual, value) <= 0;
				}),
			contains(column, value) {
				const [item] = JSON.parse(`[${value.slice(1, -1)}]`) as string[];
				return where((row) =>
					(columnOf(row, column) as string[]).includes(item),
				);
			},
			or(filter) {
				const parsed = filter.match(
					/^(\w+)\.(lt|gt)\.([\d.]+),and\(\1\.eq\.\3,id\.\2\.(".*")\)$/,
				);
				if (!parsed) throw new Error(`Unexpected filter ${filter}`);
				const [, column, past, at, id] = parsed;
				const sign = past === 'lt' ? -1 : 1;
				return where(
					(row) =>
						(sign * compare(columnOf(row, column), Number(at)) ||
							sign * compare(row.id, JSON.parse(id))) > 0,
				);
			},
			order: (column, { ascending = true } = {}) =>
				select(table, {
					...query,
					orders: [...orders, { column, sign: ascending ? 1 : -1 }],
				}),
			limit: (count) => select(table, { ...query, limit: count }),
		};
	};

	return {
		from(table: string) {
			const t = getTable(table);
			return {
				select: () => select(table, {}),
				async insert(row: Record<string, unknown>) {
					const id = row.id as string;
					if (t.has(id)) {
						return {
							error: { message: 'Duplicate primary key', code: '23505' },
						};
					}
					t.set(id, {
						id,
						version: row.version as number,
						data: structuredClone(row.data),
					});
					return { error: null };
				},
				update(row: Record<string, unknown>) {
					return {
						eq(col1: string, val1: unknown) {
							return {
								eq(col2: string, val2: unknown) {
									return {
										async select() {
											const matched: unknown[] = [];
											for (const [id, existing] of t.entries()) {
												const rec = existing as Record<string, unknown>;
												if (rec[col1] === val1 && rec[col2] === val2) {
													t.set(id, {
														id,
														version: row.version as number,
														data: structuredClone(row.data),
													});
													matched.push({ id });
												}
											}
											return { data: matched, error: null };
										},
									};
								},
							};
						},
					};
				},
				delete() {
					return {
						async eq(_col: string, val: unknown) {
							t.delete(val as string);
							return { error: null };
						},
					};
				},
			};
		},
		channel(name: string) {
			return {
				on(_type, _filter, callback) {
					const list = channels.get(name) ?? [];
					list.push(callback);
					channels.set(name, list);
					return {
						subscribe: (ready) => {
							queueMicrotask(() => ready?.('SUBSCRIBED'));
							return {};
						},
					};
				},
				async send(msg) {
					for (const cb of channels.get(name) ?? []) {
						cb({ payload: msg.payload });
					}
				},
				async unsubscribe() {
					channels.delete(name);
				},
			};
		},
	};
};

defineStorageContract({
	name: 'supabase',
	storage: () => supabaseStorage(createMockSupabase()),
	documentsRead: () => rowsRead,
});

describe('@bame/storage-supabase', () => {
	it('reads tables longer than one answer, and lists matches of a table without the match columns', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const options = { withoutColumns: true };
		const storage = supabaseStorage(createMockSupabase(options));
		const game = defineGame({
			name: 'old',
			players: 2,
			setup: () => ({}),
			moves: { pass: () => {} },
		});
		await storage.commit(
			Array.from({ length: 1200 }, (_, i) => ({
				type: 'create',
				collection: 'matches',
				doc: {
					...createMatch(game, { id: `m${i}`, players: ['a', 'b'] }),
					updatedAt: i,
				},
			})),
		);
		const newest = async () =>
			(await storage.findMatches({ userId: 'a', limit: 2 })).map(
				({ id }) => id,
			);
		expect(await storage.find('matches')).toHaveLength(1200);
		expect(await newest()).toEqual(['m1199', 'm1198']);
		expect(await newest()).toEqual(['m1199', 'm1198']);
		expect(warn).toHaveBeenCalledTimes(1);

		options.withoutColumns = false;
		rowsRead = 0;
		expect(await newest()).toEqual(['m1199', 'm1198']);
		expect(rowsRead).toBe(2);
		expect(await storage.findMatches({ userId: 'a' })).toHaveLength(1200);
		warn.mockRestore();
	});

	it('commits through `bame_commit`, or one by one while it does not exist', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const answers = [
			{ code: 'PGRST202', message: 'Could not find the function' },
			{ code: 'BM409', message: 'Version conflict', details: '1' },
		];
		const rpc = vi.fn(async (_name: string, _args: unknown) => ({
			error: answers.shift() ?? null,
		}));
		const client = { ...createMockSupabase(), rpc };
		const lobby = { id: 'l1', version: 1 };
		const batch = (id: string): StorageOperation[] => [
			{ type: 'create', collection: 'matches', doc: { id, version: 1 } },
			{
				type: 'update',
				collection: 'lobbies',
				doc: { ...lobby, version: 2 },
				expectedVersion: 1,
			},
		];

		const storage = supabaseStorage(client);
		await storage.create('lobbies', lobby);
		await storage.commit(batch('m1'));
		await storage.commit([
			{ type: 'create', collection: 'matches', doc: { id: 'm2', version: 1 } },
		]);
		expect(await storage.find('matches')).toHaveLength(2);
		expect(rpc).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledTimes(1);

		await expect(
			supabaseStorage(client).commit(batch('m3')),
		).rejects.toMatchObject({
			name: 'VersionConflictError',
			collection: 'lobbies',
			id: 'l1',
			expectedVersion: 1,
		});
		expect(rpc).toHaveBeenLastCalledWith('bame_commit', {
			operations: batch('m3'),
		});
		warn.mockRestore();
	});

	it('performs CRUD, CAS version checks, atomic commit, and realtime broadcast pub/sub', async () => {
		const mockClient = createMockSupabase();
		const storage = supabaseStorage(mockClient);
		const realtime = supabaseRealtime(mockClient);

		await storage.create('matches', { id: 'm1', version: 1, turn: 1 });
		expect(await storage.get('matches', 'm1')).toEqual({
			id: 'm1',
			version: 1,
			turn: 1,
		});

		await storage.update('matches', { id: 'm1', version: 2, turn: 2 }, 1);
		await expect(
			storage.update('matches', { id: 'm1', version: 3, turn: 3 }, 1),
		).rejects.toThrow(VersionConflictError);

		await storage.commit([
			{
				type: 'update',
				collection: 'matches',
				doc: { id: 'm1', version: 3, turn: 3 },
				expectedVersion: 2,
			},
			{
				type: 'create',
				collection: 'lobbies',
				doc: { id: 'l1', version: 1, status: 'started' },
			},
		]);
		expect(await storage.get('lobbies', 'l1')).toEqual({
			id: 'l1',
			version: 1,
			status: 'started',
		});

		const received: unknown[] = [];
		const unsub = realtime.subscribe('match:m1', (msg) => {
			received.push(msg);
		});
		await realtime.publish('match:m1', { hello: 'world' });
		expect(received).toEqual([{ hello: 'world' }]);
		unsub();
	});

	it('extracts and verifies bearer tokens via createSupabaseUserResolver', async () => {
		expect(extractBearerToken(new Request('http://localhost'))).toBeNull();
		expect(
			extractBearerToken(
				new Request('http://localhost', {
					headers: { authorization: 'bearer my-jwt' },
				}),
			),
		).toBe('my-jwt');

		const getUser = vi
			.fn()
			.mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null })
			.mockResolvedValueOnce({
				data: { user: null },
				error: { message: 'bad' },
			});
		const resolve = createSupabaseUserResolver({ auth: { getUser } });

		expect(await resolve(new Request('http://localhost'))).toBeNull();
		expect(
			await resolve(
				new Request('http://localhost', {
					headers: { authorization: 'Bearer valid-jwt' },
				}),
			),
		).toBe('u1');
		expect(
			await resolve(
				new Request('http://localhost', {
					headers: { authorization: 'bearer bad-jwt' },
				}),
			),
		).toBeNull();
		expect(getUser).toHaveBeenCalledTimes(2);
	});
});
