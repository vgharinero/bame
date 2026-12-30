import { describe, expect, it } from 'vitest';
import {
	createMatch,
	defineGame,
	type Match,
	type MatchView,
	type MoveContext,
} from '../engine/index.js';
import { memoryStorage, type Storage } from '../store/index.js';
import { createBame } from './create-bame.js';
import type { ListMatchesFilter } from './matches.js';
import { createBameClient, createBameHandler } from './network.js';

const setup = () => ({ skipped: 0 });
const game = defineGame({
	name: 'lists',
	players: 2,
	setup,
	turnTimeout: { ms: 1000, action: () => ({ move: 'skip' }) },
	moves: {
		skip: ({ state }: MoveContext<{ skipped: number }>) => {
			state.skipped += 1;
		},
	},
});

const DAY = 86_400_000;
const start = Date.now();
const stored = (
	id: string,
	players: string[],
	changes: Partial<Match> = {},
) => ({
	...createMatch(game, { id, players }),
	updatedAt: start,
	deadline: start + DAY,
	...changes,
});

/** A server over `matches`, counting the documents its queries load. */
async function serve(
	matches: ReturnType<typeof stored>[],
	{ indexed = true } = {},
) {
	const memory = memoryStorage({ matches });
	const loaded = { count: 0 };
	const counted = async <T>(docs: Promise<T[]>) => {
		loaded.count += (await docs).length;
		return docs;
	};
	const storage: Storage = {
		...memory,
		find: (collection, where) => counted(memory.find(collection, where)),
		findMatches: indexed
			? (query) => counted(memory.findMatches(query))
			: undefined,
	};
	const bame = createBame({ games: [game], storage });
	const { fetch } = createBameHandler(bame, { unsafeTrustClientIds: true });
	const client = createBameClient({
		url: 'http://localhost/api/bame',
		fetch: (input, init) => fetch(new Request(input, init)),
	});
	return { bame, client, loaded };
}

const others = Array.from({ length: 300 }, (_, i) =>
	stored(`other-${i}`, ['x', 'y']),
);

describe('matches.list', () => {
	it('pages through one user’s matches, loading only those', async () => {
		const own = Array.from({ length: 130 }, (_, i) =>
			stored(`own-${i}`, i % 2 ? ['alice', 'bob'] : ['bob', 'alice'], {
				updatedAt: start + Math.floor(i / 7),
				status: i % 10 === 0 ? 'finished' : 'active',
			}),
		);
		const { bame, client, loaded } = await serve([...others, ...own]);
		const pages = async (filter: ListMatchesFilter) => {
			const ids: string[] = [];
			let after: MatchView | undefined;
			do {
				const page = await client.matches.list({ ...filter, limit: 25, after });
				ids.push(...page.map(({ id }) => id));
				after = page.length === 25 ? page.at(-1) : undefined;
			} while (after);
			return ids;
		};
		const ids = (matches: Match[]) => matches.map(({ id }) => id).sort();

		const all = await pages({ userId: 'alice' });
		expect([...all].sort()).toEqual(ids(own));
		expect(loaded.count).toBe(130);
		const updatedAt = new Map(own.map((m) => [m.id, m.updatedAt]));
		const times = all.map((id) => updatedAt.get(id) as number);
		expect(times).toEqual([...times].sort((a, b) => b - a));

		expect(
			(await pages({ userId: 'alice', waitingForUserId: 'alice' })).sort(),
		).toEqual(ids(own.filter((_, i) => i % 2 && i % 10)));
		expect((await pages({ userId: 'bob', status: 'finished' })).sort()).toEqual(
			ids(own.filter((m) => m.status === 'finished')),
		);

		// Server code gets everything unless it asks for less; clients get a page.
		expect(await bame.matches.list({ userId: 'alice' })).toHaveLength(130);
		expect(await client.matches.list({ userId: 'alice' })).toHaveLength(100);
		await expect(
			client.matches.list({ userId: 'alice', limit: 101 }),
		).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
	});

	it('combines a user with someone else the match waits for', async () => {
		const { bame } = await serve([
			stored('1', ['bob', 'carol'], { updatedAt: start + 3 }),
			stored('2', ['bob', 'alice'], { updatedAt: start + 2 }),
			stored('3', ['bob', 'alice'], { updatedAt: start + 1 }),
			stored('4', ['alice', 'bob']),
		]);
		const list = (after?: MatchView) =>
			bame.matches.list({
				userId: 'alice',
				waitingForUserId: 'bob',
				limit: 1,
				after,
			});
		const [first] = await list();
		const [second] = await list(first);
		expect([first.id, second.id]).toEqual(['2', '3']);
		expect(await list(second)).toEqual([]);
	});
});

describe('matches.expireDue', () => {
	const due = ['a', 'b', 'c'].map((id) =>
		stored(id, ['alice', 'bob'], { deadline: start - 1 }),
	);

	it('loads only the matches that are due', async () => {
		const { bame, loaded } = await serve([...others, ...due]);
		expect(await bame.matches.expireDue()).toBe(3);
		expect(loaded.count).toBe(3);
		expect(await bame.matches.expireDue()).toBe(0);
	});

	it('works on storage that cannot query matches', async () => {
		const { bame } = await serve([...others, ...due], { indexed: false });
		expect(await bame.matches.expireDue()).toBe(3);
		expect(
			(await bame.matches.list({ waitingForUserId: 'bob', limit: 2 })).length,
		).toBe(2);
	});
});
