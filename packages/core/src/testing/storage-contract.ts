import { defineGame } from '../engine/define-game.js';
import { createMatch } from '../engine/runner.js';
import type { Match } from '../engine/types.js';
import { canonicalJson, matchesQuery, scanMatches } from '../store/index.js';
import type { MatchQuery, Storage, StorageOperation } from '../store/types.js';
import type { TestCaseFn, TestSuiteFn } from './contract.js';

export interface StorageContractSpec {
	name: string;
	/**
	 * The storage to check, asked for once per test. It may be a real, shared
	 * database: every document has a unique ID and is deleted afterwards.
	 */
	storage: () => Storage | Promise<Storage>;
	/**
	 * How many match documents the adapter has loaded so far. When given, lists
	 * must not load more matches than they return.
	 */
	documentsRead?: () => number;
	describe?: TestSuiteFn;
	it?: TestCaseFn;
}

function check(condition: unknown, message: string): asserts condition {
	if (!condition)
		throw new Error(`Storage contract assertion failed: ${message}`);
}

function same(actual: unknown, expected: unknown, label: string): void {
	const [a, b] = [canonicalJson(actual), canonicalJson(expected)];
	check(a === b, `${label}: expected ${b}, got ${a}`);
}

async function rejectsAsConflict(
	work: Promise<unknown>,
	label: string,
): Promise<void> {
	const error = await work.then(
		() => undefined,
		(reason: unknown) => reason,
	);
	check(
		(error as Error | undefined)?.name === 'VersionConflictError',
		`${label} must reject with VersionConflictError (got ${String(error)})`,
	);
}

const idsOf = (docs: readonly { id: string }[]) => docs.map(({ id }) => id);
const sorted = (ids: readonly string[]) => [...ids].sort();

const setup = () => ({ board: [[null, 'x"\\ü'], []], empty: {} });
const contractGame = defineGame({
	name: 'storage-contract',
	players: { min: 2, max: 3 },
	setup,
	moves: { pass: () => {} },
});

/** Documents of one test: unique to it, and deleted at the end. */
function createFixture(storage: Storage) {
	const run = globalThis.crypto.randomUUID().slice(0, 8);
	const created = new Map<string, Match>();
	const read = (query: MatchQuery) =>
		storage.findMatches
			? storage.findMatches<Match>(query)
			: scanMatches<Match>(storage, query);
	return {
		read,
		/** An ID nobody else uses. */
		own: (name: string) => `${name}-${run}`,
		match(name: string, players: string[], changes: Partial<Match> = {}) {
			return {
				...createMatch(contractGame, { id: `${run}-${name}`, players }),
				game: `contract-${run}`,
				createdAt: 1,
				updatedAt: 1,
				...changes,
			} as Match;
		},
		async save(...matches: Match[]) {
			const operations = matches.map((doc): StorageOperation => {
				const previous = created.get(doc.id);
				return previous
					? {
							type: 'update',
							collection: 'matches',
							doc,
							expectedVersion: previous.version,
						}
					: { type: 'create', collection: 'matches', doc };
			});
			await storage.commit(operations);
			for (const match of matches) created.set(match.id, match);
		},
		saved: () => [...created.values()],
		/** Every page of `query`, checking that only the last one is short. */
		async pages(query: MatchQuery & { limit: number }) {
			const all: Match[] = [];
			let after = query.after;
			for (;;) {
				const page = await read({ ...query, after });
				check(page.length <= query.limit, 'a page must respect `limit`');
				all.push(...page);
				const last = page.at(-1);
				if (!last || page.length < query.limit) return all;
				after = {
					id: last.id,
					at:
						query.dueBy === undefined
							? last.updatedAt
							: (last.deadline as number),
				};
			}
		},
		async cleanUp() {
			for (const id of created.keys()) await storage.delete('matches', id);
		},
	};
}

type Fixture = ReturnType<typeof createFixture>;

/**
 * Reusable checks for a `Storage` adapter: versioned writes, atomic commits
 * and, through `findMatches` (or `find` when it is absent), the match lists.
 */
export function defineStorageContract(spec: StorageContractSpec): void {
	const globals = globalThis as typeof globalThis & {
		describe?: TestSuiteFn;
		it?: TestCaseFn;
	};
	const describeFn = spec.describe ?? globals.describe;
	const itFn = spec.it ?? globals.it;
	if (!describeFn || !itFn)
		throw new Error(
			'defineStorageContract requires global describe/it (e.g. Vitest globals) or explicit spec.describe / spec.it',
		);
	const test = (
		name: string,
		run: (fixture: Fixture, storage: Storage) => Promise<void>,
	) =>
		itFn(name, async () => {
			const storage = await spec.storage();
			const fixture = createFixture(storage);
			try {
				await run(fixture, storage);
			} finally {
				await fixture.cleanUp();
			}
		});

	describeFn(`@bame/core storage contract: ${spec.name}`, () => {
		test('stores versioned documents and rejects stale writes', async (f, storage) => {
			const match = f.match('m', [f.own('a'), f.own('b')]);
			const next = { ...match, version: 2, updatedAt: 2 };
			await f.save(match);
			await rejectsAsConflict(
				storage.create('matches', match),
				'creating a document that exists',
			);
			await f.save(next);
			await rejectsAsConflict(
				storage.update('matches', next, 1),
				'updating from an old version',
			);
			same(await storage.get('matches', match.id), next, 'get');
			same(
				await storage.find<Match>('matches', { game: match.game }),
				[next],
				'find',
			);
			await storage.delete('matches', match.id);
			same(await storage.get('matches', match.id), null, 'get after delete');
			same(await f.read({ game: match.game }), [], 'list after delete');
		});

		test('commits every operation or none', async (f, storage) => {
			const players = [f.own('a'), f.own('b')];
			const [first, second] = [f.match('1', players), f.match('2', players)];
			await f.save(first);
			await rejectsAsConflict(
				storage.commit([
					{ type: 'create', collection: 'matches', doc: second },
					{
						type: 'update',
						collection: 'matches',
						doc: { ...first, version: 9 },
						expectedVersion: 8,
					},
				]),
				'a commit with one stale operation',
			);
			same(await storage.get('matches', second.id), null, 'rolled-back create');
			same(
				await f.read({ userId: players[0] }),
				[first],
				'list after a rolled-back commit',
			);
		});

		test('lists matches by user, awaited user, status and game', async (f) => {
			// IDs with characters that query languages give a meaning to.
			const [a, b, c] = ['a', 'b,"c"\\{d}', "e'(f).*:%_g"].map(f.own);
			const base = f.match('base', [a, b]);
			const otherGame = f.own('other');
			const eliminated = { ...base.turn, eliminated: [base.players[1].id] };
			await f.save(
				f.match('a-turn', [a, b], { updatedAt: 5 }),
				f.match('b-turn', [b, a], { updatedAt: 4 }),
				f.match('asks-both', [a, b, c], {
					turn: { ...base.turn, waitingFor: [b, c] },
					updatedAt: 3,
				}),
				f.match('asks-eliminated', [a, b, c], {
					turn: { ...eliminated, waitingFor: [b, c] },
					updatedAt: 3,
				}),
				f.match('nobody-asked', [c, b], {
					turn: { ...f.match('x', [c, b]).turn, waitingFor: [] },
					updatedAt: 2,
				}),
				f.match('finished', [a, b], { status: 'finished', updatedAt: 6 }),
				f.match('other-game', [a, c], { game: otherGame, updatedAt: 7 }),
				f.match('handed-over', [a, b], {
					players: [{ id: a, index: 0, userId: c }, base.players[1]],
					updatedAt: 8,
				}),
			);
			const { game } = base;
			const queries: MatchQuery[] = [{ game }, { game, status: 'finished' }];
			for (const userId of [a, b, c])
				queries.push(
					{ userId },
					{ userId, status: 'active' },
					{ userId, status: 'finished' },
					{ userId, game: otherGame },
					{ userId, status: 'active', game },
					{ waitingForUserId: userId },
					{ waitingForUserId: userId, game },
				);
			for (const query of queries) {
				const expected = f.saved().filter((m) => matchesQuery(m, query));
				const found = await f.read(query);
				const label = `list ${JSON.stringify(query)}`;
				same(sorted(idsOf(found)), sorted(idsOf(expected)), label);
				check(
					found.every(
						(m, i) => i === 0 || found[i - 1].updatedAt >= m.updatedAt,
					),
					`${label} must be sorted by updatedAt, newest first`,
				);
				for (const match of found)
					same(
						match,
						expected.find(({ id }) => id === match.id),
						`${label} must return documents as they were stored`,
					);
			}
			same(
				idsOf(await f.read({ waitingForUserId: b })),
				[f.match('b-turn', [a, b]).id, f.match('asks-both', [a, b]).id],
				'matches waiting for someone whose turn it is or who was asked',
			);
		});

		test('moves a match between lists when it changes', async (f) => {
			const [a, b, c] = ['a', 'b', 'c'].map(f.own);
			const match = f.match('m', [a, b], { deadline: 10 });
			const lists = async () => ({
				a: (await f.read({ userId: a })).length,
				c: (await f.read({ userId: c })).length,
				waitingForB: (await f.read({ waitingForUserId: b })).length,
				finishedB: (await f.read({ userId: b, status: 'finished' })).length,
				due: (await f.read({ dueBy: 10 })).filter((m) => m.id === match.id)
					.length,
			});
			await f.save(match);
			const start = { a: 1, c: 0, waitingForB: 0, finishedB: 0, due: 1 };
			same(await lists(), start, 'lists of a new match');
			const handedOver: Match = {
				...match,
				version: 2,
				players: [{ ...match.players[0], userId: c }, match.players[1]],
				turn: { ...match.turn, currentPlayerId: b, currentPlayerIndex: 1 },
				deadline: 20,
			};
			await f.save(handedOver);
			same(
				await lists(),
				{ a: 0, c: 1, waitingForB: 1, finishedB: 0, due: 0 },
				'lists after a handover, a turn and a new deadline',
			);
			await f.save({
				...handedOver,
				version: 3,
				status: 'finished',
				deadline: 5,
			});
			same(
				await lists(),
				{ a: 0, c: 1, waitingForB: 0, finishedB: 1, due: 0 },
				'lists of a finished match',
			);
		});

		test('pages through matches with equal sort values', async (f) => {
			const [a, b] = ['a', 'b'].map(f.own);
			const matches = Array.from({ length: 23 }, (_, i) =>
				f.match(`${i}`, [a, b], {
					updatedAt: 1 + (i % 3),
					status: i % 5 === 0 ? 'finished' : 'active',
					// Long past, so real matches in the same database are not due.
					deadline: 1 + (i % 4),
				}),
			);
			await f.save(...matches);
			for (const limit of [1, 4, 18, 23]) {
				const byUser = await f.pages({ userId: a, limit });
				same(sorted(idsOf(byUser)), sorted(idsOf(matches)), 'pages by user');
				check(
					byUser.every(
						(m, i) => i === 0 || byUser[i - 1].updatedAt >= m.updatedAt,
					),
					'pages must go from newest to oldest',
				);
				same(
					sorted(
						idsOf(
							await f.pages({
								waitingForUserId: a,
								game: matches[0].game,
								limit,
							}),
						),
					),
					sorted(idsOf(matches.filter((m) => m.status === 'active'))),
					'pages by awaited user',
				);
				const due = await f.pages({ dueBy: 3, limit });
				same(
					sorted(idsOf(due)),
					sorted(
						idsOf(
							matches.filter(
								(m) => m.status === 'active' && (m.deadline ?? 0) <= 3,
							),
						),
					),
					'pages of due matches',
				);
				check(
					due.every(
						(m, i) =>
							i === 0 || (due[i - 1].deadline ?? 0) <= (m.deadline ?? 0),
					),
					'due matches must go from the earliest deadline to the latest',
				);
			}
		});

		const { documentsRead } = spec;
		if (documentsRead)
			test('loads no more matches than it returns', async (f) => {
				const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(f.own);
				await f.save(
					...Array.from({ length: 60 }, (_, i) =>
						f.match(`other-${i}`, [c, d], { updatedAt: i, deadline: 1e15 }),
					),
					...Array.from({ length: 9 }, (_, i) =>
						f.match(`own-${i}`, [a, b], { updatedAt: 1, deadline: 1 }),
					),
				);
				const queries: MatchQuery[] = [
					{ userId: a },
					{ userId: a, limit: 3 },
					{ waitingForUserId: a, game: f.match('x', [a, b]).game },
					{ dueBy: 1 },
				];
				for (const query of queries) {
					const before = documentsRead();
					const { length } = await f.read(query);
					const loaded = documentsRead() - before;
					check(length === (query.limit ?? 9), 'every match must be found');
					check(
						loaded <= length,
						`${JSON.stringify(query)} loaded ${loaded} matches to return ${length}`,
					);
				}
			});
	});
}
