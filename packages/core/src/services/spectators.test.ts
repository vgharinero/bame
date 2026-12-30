import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	defineGame,
	type MatchView,
	type MoveContext,
	type ViewContext,
} from '../engine/index.js';
import { type CreateBameOptions, createBame } from './create-bame.js';
import { startLobbyMatch } from './lobbies.js';
import {
	type CreateBameHandlerOptions,
	createBameClient,
	createBameHandler,
} from './network.js';
import { matchPresenceScope } from './presence.js';

interface State {
	drawn: number;
	hands: Record<string, string>;
}
interface View {
	drawn: number;
	hand: string | null;
}

const draw = ({ state }: MoveContext<State>) => {
	state.drawn += 1;
};
const setup = (): State => ({
	drawn: 0,
	hands: { alice: 'secret-a', bob: 'secret-b' },
});
const cards = defineGame({
	name: 'spectated-cards',
	players: 2,
	setup,
	moves: { draw },
	view: ({ state, playerId }: ViewContext<State>): View => ({
		drawn: state.drawn,
		hand: playerId === null ? null : state.hands[playerId],
	}),
});
/** Its author forgot that `playerId` can be `null`. */
const seatedOnly = defineGame({
	name: 'spectated-seated-only',
	players: 2,
	setup,
	moves: { draw },
	view: ({ state, playerId }: ViewContext<State>): View => ({
		drawn: state.drawn,
		hand: state.hands[playerId as string].toUpperCase(),
	}),
});

const url = 'http://localhost/api/bame';
const cleanups: Array<() => void> = [];
afterEach(() => {
	for (const stop of cleanups.splice(0)) stop();
});

/** A server that identifies callers by their bearer token, and a started match. */
async function serve(
	canSpectate?: CreateBameHandlerOptions['canSpectate'],
	options: Partial<CreateBameOptions> = {},
) {
	const bame = createBame({ games: [cards], ...options });
	const { fetch } = createBameHandler(bame, {
		getUserId: (req) =>
			req.headers.get('authorization')?.replace('Bearer ', '') ?? null,
		canSpectate,
	});
	const headersFor = (token: string | null): Record<string, string> =>
		token ? { Authorization: `Bearer ${token}` } : {};
	const signedInAs = (token: string | null) =>
		createBameClient({
			url,
			headers: headersFor(token),
			fetch: (input, init) => fetch(new Request(input, init)),
		});
	const open = (token: string | null, query: string) =>
		fetch(new Request(`${url}?${query}`, { headers: headersFor(token) }));
	const { id } = await startLobbyMatch(bame.lobbies, {
		game: [...bame.games.keys()][0],
		players: ['alice', 'bob'],
	});
	return { bame, signedInAs, open, id };
}

type Runtime = Pick<ReturnType<typeof createBame>, 'matches'>;

/** Subscribe and collect what arrives. */
function watch(
	{ matches }: { matches: Pick<Runtime['matches'], 'subscribe'> },
	matchId: string,
	userId: string | null,
) {
	const views: MatchView<View>[] = [];
	const errors: unknown[] = [];
	const onReady = vi.fn();
	const stop = matches.subscribe<View>(
		matchId,
		userId,
		(view) => {
			views.push(view);
		},
		{ onReady, onError: (error) => errors.push(error) },
	);
	cleanups.push(stop);
	return {
		views,
		errors,
		stop,
		ready: () => vi.waitFor(() => expect(onReady).toHaveBeenCalled()),
	};
}

describe('spectators over HTTP', () => {
	it.each([
		['signed in, with their own ID', 'eve', 'eve'],
		['signed in, without an ID', 'eve', null],
		['signed out, with a guest ID', null, 'guest-1'],
		['signed out, without an ID', null, null],
	])('sends live spectator views to someone %s', async (_, token, userId) => {
		const { bame, signedInAs, id } = await serve(() => true);
		const eve = watch(signedInAs(token), id, userId);
		const alice = watch(signedInAs('alice'), id, 'alice');
		await Promise.all([eve.ready(), alice.ready()]);

		await signedInAs('alice').matches.move({
			userId: 'alice',
			matchId: id,
			move: 'draw',
		});
		await vi.waitFor(() => {
			expect(eve.views.at(-1)?.state).toEqual({ drawn: 1, hand: null });
			expect(alice.views.at(-1)?.state).toEqual({
				drawn: 1,
				hand: 'secret-a',
			});
		});
		for (const view of eve.views) expect(view.playerId).toBeNull();
		expect(JSON.stringify(eve.views)).not.toContain('secret');

		// Closing a player's stream marks them offline; a spectator leaves no trace.
		eve.stop();
		alice.stop();
		await vi.waitFor(async () => {
			const { entries } = await bame.presence.get(matchPresenceScope(id));
			expect(Object.keys(entries)).toEqual(['alice']);
		});
	});

	it('works on a stream shared with other channels', async () => {
		const { bame, signedInAs, id } = await serve(() => true);
		const client = signedInAs('eve');
		cleanups.push(client.matches.subscribeNotifications('eve', () => {}));
		const eve = watch(client, id, 'eve');
		await eve.ready();
		await bame.matches.move({ userId: 'alice', matchId: id, move: 'draw' });
		await vi.waitFor(() =>
			expect(eve.views.at(-1)?.state).toEqual({ drawn: 1, hand: null }),
		);
	});

	it.each([
		['there is no canSpectate', undefined],
		['canSpectate refuses', () => false],
	])('shows outsiders nothing when %s', async (_, canSpectate) => {
		const { bame, signedInAs, id } = await serve(canSpectate);
		const attempts = [
			{ token: 'eve', userId: 'eve', code: 'FORBIDDEN' },
			{ token: 'eve', userId: null, code: 'FORBIDDEN' },
			{ token: null, userId: 'guest-1', code: 'UNAUTHORIZED' },
			{ token: null, userId: null, code: 'FORBIDDEN' },
		];
		const outsiders = [];
		for (const { token, userId, code } of attempts) {
			const client = signedInAs(token);
			await expect(client.matches.get(id, userId)).rejects.toMatchObject({
				code: 'FORBIDDEN',
			});
			const outsider = watch(client, id, userId);
			await vi.waitFor(() =>
				expect(outsider.errors).toEqual([expect.objectContaining({ code })]),
			);
			outsiders.push(outsider);
		}
		const alice = watch(signedInAs('alice'), id, 'alice');
		await alice.ready();
		await bame.matches.move({ userId: 'alice', matchId: id, move: 'draw' });
		await vi.waitFor(() => expect(alice.views.at(-1)?.state.drawn).toBe(1));
		for (const { views } of outsiders) expect(views).toEqual([]);
	});

	it('never opens a player channel for a spectator', async () => {
		const { open, id } = await serve(() => true);
		const alices = `channel=${encodeURIComponent(`match:${id}:player:alice`)}`;
		const own = `channel=${encodeURIComponent(`match:${id}:player:eve`)}`;
		expect((await open('eve', alices)).status).toBe(403);
		expect((await open('eve', `${alices}&userId=alice`)).status).toBe(403);
		expect((await open(null, alices)).status).toBe(401);

		const shared = await open('eve', `mux=1&${alices}&${own}`);
		const reader = shared.body?.getReader();
		if (!reader) throw new Error('Expected a stream');
		let text = '';
		while (!text.includes('event: ready'))
			text += new TextDecoder().decode((await reader.read()).value);
		await reader.cancel();
		expect(text).toContain('event: channel_error');
		expect(text).toContain('"code":"FORBIDDEN"');
		expect(text).toContain('"playerId":null');
		expect(text).not.toContain('secret');
	});

	it('gives a signed-in player their own view, not the spectator one', async () => {
		const { signedInAs, id } = await serve(() => true);
		const alice = watch(signedInAs('alice'), id, null);
		await alice.ready();
		expect(alice.views[0]).toMatchObject({
			playerId: 'alice',
			state: { hand: 'secret-a' },
		});
	});

	it('closes the stream, without the update, once permission is withdrawn', async () => {
		let allowed = true;
		const { bame, signedInAs, id } = await serve(() => allowed);
		const eve = watch(signedInAs('eve'), id, 'eve');
		await eve.ready();
		allowed = false;
		await bame.matches.move({ userId: 'alice', matchId: id, move: 'draw' });
		await vi.waitFor(() =>
			expect(eve.errors).toEqual([
				expect.objectContaining({ code: 'FORBIDDEN' }),
			]),
		);
		expect(eve.views.map((view) => view.state.drawn)).toEqual([0]);
	});
});

describe('spectators in process', () => {
	it('sends the spectator view to anyone without a seat, and players only their own', async () => {
		const { bame, id } = await serve();
		const eve = watch(bame, id, 'eve');
		const anonymous = watch(bame, id, null);
		const alice = watch(bame, id, 'alice');
		await Promise.all([eve.ready(), anonymous.ready(), alice.ready()]);
		await bame.matches.move({ userId: 'alice', matchId: id, move: 'draw' });
		await vi.waitFor(() => {
			expect(alice.views.map((view) => view.playerId)).toEqual(['alice']);
			for (const { views } of [eve, anonymous])
				expect(views).toEqual([
					expect.objectContaining({
						playerId: null,
						state: { drawn: 1, hand: null },
					}),
				]);
		});
		expect(await bame.matches.get(id, 'eve')).toEqual(eve.views[0]);
	});

	it('keeps players playing when the game cannot show spectators a view', async () => {
		const onError = vi.fn();
		const { bame, id } = await serve(undefined, {
			games: [seatedOnly],
			onError,
		});
		const eve = watch(bame, id, 'eve');
		const bob = watch(bame, id, 'bob');
		await Promise.all([eve.ready(), bob.ready()]);
		onError.mockClear();
		expect(
			await bame.matches.move({ userId: 'alice', matchId: id, move: 'draw' }),
		).toMatchObject({ ok: true });
		await vi.waitFor(() =>
			expect(bob.views.map((view) => view.state.drawn)).toEqual([1]),
		);
		expect(onError).toHaveBeenCalledExactlyOnceWith(
			expect.any(TypeError),
			expect.objectContaining({
				matchId: id,
				operation: 'match.spectatorView',
			}),
		);
		expect(eve.views).toEqual([]);
	});
});
