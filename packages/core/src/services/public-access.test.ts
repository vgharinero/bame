import { expect, it } from 'vitest';
import { defineGame } from '../engine/index.js';
import { createBame } from './create-bame.js';
import {
	type CreateBameHandlerOptions,
	createBameClient,
	createBameHandler,
} from './network.js';

const game = defineGame({
	name: 'public-access',
	players: 2,
	setup: () => ({}),
	moves: { pass: () => {} },
});

function serve(options: Partial<CreateBameHandlerOptions> = {}) {
	const bame = createBame({ games: [game] });
	const { fetch } = createBameHandler(bame, {
		getUserId: (req) => req.headers.get('x-user'),
		...options,
	} as CreateBameHandlerOptions);
	const as = (user?: string) =>
		createBameClient({
			url: 'http://localhost/api/bame',
			headers: user ? { 'x-user': user } : {},
			fetch: (input, init) => fetch(new Request(input, init)),
		});
	return { bame, as, fetch };
}

it('shows the leaderboard to signed-in users only, unless it is public', async () => {
	const closed = serve();
	await closed.bame.profiles.ensure('alice');
	await expect(closed.as().profiles.list()).rejects.toMatchObject({
		httpStatus: 401,
		code: 'UNAUTHORIZED',
	});
	expect(await closed.as('bob').profiles.list()).toHaveLength(1);

	const open = serve({ publicLeaderboard: true });
	await open.bame.profiles.ensure('alice');
	expect(await open.as().profiles.list()).toHaveLength(1);

	const guests = serve({ getUserId: undefined, unsafeTrustClientIds: true });
	await guests.bame.profiles.ensure('alice');
	expect(await guests.as().profiles.list()).toHaveLength(1);
});

it('pages through the leaderboard without skipping ties', async () => {
	const { bame, as } = serve();
	const wins = { c: 2, a: 1, d: 1, b: 1, e: 0 };
	for (const [id, won] of Object.entries(wins)) {
		const profile = await bame.profiles.ensure(id);
		await bame.storage.update(
			'profiles',
			{ ...profile, version: 2, stats: { ...profile.stats, wins: won } },
			1,
		);
	}
	const { profiles } = as('alice');
	const first = await profiles.list({ limit: 2 });
	const second = await profiles.list({ limit: 2, after: first[1] });
	const last = await profiles.list({ limit: 2, after: second[1] });
	expect([first, second, last].map((page) => page.map((p) => p.id))).toEqual([
		['c', 'a'],
		['b', 'd'],
		['e'],
	]);
	await expect(profiles.list({ limit: 101 })).rejects.toMatchObject({
		code: 'INVALID_REQUEST',
	});
});

it('returns at most 100 profiles to a client that sets no limit', async () => {
	const { bame, as } = serve();
	for (let i = 0; i < 101; i++) await bame.profiles.ensure(`player-${i}`);
	expect(await as('alice').profiles.list()).toHaveLength(100);
	expect(await bame.profiles.list()).toHaveLength(101);
});

it('lets the server refuse requests by action', async () => {
	const seen: string[] = [];
	let guesses = 0;
	const { as, fetch } = serve({
		rateLimit: ({ request, action }) => {
			seen.push(`${request.headers.get('x-user')} ${action}`);
			return action === 'lobbies.previewByCode'
				? ++guesses <= 2
				: action !== 'subscribe';
		},
	});
	const { lobbies } = as('eve');
	expect(await lobbies.previewByCode('AAAAAA')).toBeNull();
	expect(await lobbies.previewByCode('AAAAAB')).toBeNull();
	await expect(lobbies.previewByCode('AAAAAC')).rejects.toMatchObject({
		httpStatus: 429,
		code: 'TOO_MANY_REQUESTS',
	});
	expect(await lobbies.list()).toEqual([]);
	const stream = await fetch(
		new Request('http://localhost/api/bame?channel=profile:eve'),
	);
	expect(stream.status).toBe(429);
	expect(seen).toEqual([
		'eve lobbies.previewByCode',
		'eve lobbies.previewByCode',
		'eve lobbies.previewByCode',
		'eve lobbies.list',
		'null subscribe',
	]);
});
