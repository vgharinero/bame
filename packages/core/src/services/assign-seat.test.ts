import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	defineGame,
	type EndIfContext,
	type GameNotification,
	type Match,
	type MatchView,
	type MoveContext,
	type SetupContext,
	type ViewContext,
} from '../engine/index.js';
import { exportSnapshot, forkMatch, importSnapshot } from '../replay/index.js';
import { checkReplayConsistency } from '../testing/replay-consistency.js';
import {
	type BameInstance,
	type CreateBameOptions,
	createBame,
} from './create-bame.js';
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
	/** What the rules were told about the players, as JSON. */
	seen: string;
}
interface View {
	drawn: number;
	hand: string | null;
	seen: string;
}

const play =
	(effect: (ctx: MoveContext<State>) => void) => (ctx: MoveContext<State>) => {
		ctx.state.seen = JSON.stringify([ctx.player, ctx.players]);
		return effect(ctx);
	};
const setup = ({ players }: SetupContext): State => ({
	drawn: 0,
	hands: Object.fromEntries(players.map((p) => [p.id, `secret-${p.id}`])),
	seen: '',
});
const cards = defineGame({
	name: 'handover-cards',
	players: { min: 2, max: 3 },
	setup,
	turn: { allowUndo: true },
	moves: {
		draw: play(({ state }) => {
			state.drawn += 1;
		}),
		ask: play(({ waitFor }) => waitFor('all')),
		answer: play(({ state, turn, player, waitFor }) => {
			state.drawn += 1;
			waitFor((turn.waitingFor ?? []).filter((id) => id !== player.id));
		}),
		poke: play(({ notify, keepTurn }) => {
			notify({ to: 'opponents', type: 'poke', message: 'Hey' });
			keepTurn();
		}),
		win: play(({ state }) => {
			state.drawn = 100;
		}),
	},
	onForfeit: () => {},
	endIf: ({ state, player }: EndIfContext<State>) =>
		state.drawn >= 100
			? { winner: player.id, scores: { [player.id]: 7 } }
			: undefined,
	view: ({ state, playerId, players }: ViewContext<State>): View => ({
		drawn: state.drawn,
		hand: playerId === null ? null : state.hands[playerId],
		seen: state.seen + JSON.stringify(players),
	}),
});

const url = 'http://localhost/api/bame';
const cleanups: Array<() => void> = [];
afterEach(() => {
	for (const stop of cleanups.splice(0)) stop();
});

/** A server that identifies callers by their bearer token, and a started match. */
async function serve({
	players = ['alice', 'bob'],
	canSpectate,
	...options
}: Partial<CreateBameOptions> &
	Pick<CreateBameHandlerOptions, 'canSpectate'> & { players?: string[] } = {}) {
	const bame = createBame({ games: [cards], ...options });
	const { fetch } = createBameHandler(bame, {
		getUserId: (req) =>
			req.headers.get('authorization')?.replace('Bearer ', '') ?? null,
		canSpectate,
	});
	const as = (userId: string) =>
		createBameClient({
			url,
			headers: { Authorization: `Bearer ${userId}` },
			fetch: (input, init) => fetch(new Request(input, init)),
		});
	const { id: matchId } = await startLobbyMatch(bame.lobbies, {
		game: cards.name,
		players,
	});
	const move = (userId: string, name: string, requestId?: string) =>
		requestId
			? as(userId).matches.move({
					userId,
					matchId,
					move: name,
					requestId,
					expectedVersion: 1,
				})
			: as(userId).matches.move({ userId, matchId, move: name });
	const assign = (playerId: string, userId: string) =>
		bame.matches.assignSeat({ matchId, playerId, userId });
	const stored = async () =>
		(await bame.storage.get<Match<State>>('matches', matchId)) as Match<State>;
	/** Open a stream and wait until it is live. */
	const watch = async (
		userId: string,
		runtime: {
			matches: Pick<BameInstance['matches'], 'subscribe'>;
		} = as(userId),
	) => {
		const views: MatchView<View>[] = [];
		const errors: unknown[] = [];
		const onReady = vi.fn();
		cleanups.push(
			runtime.matches.subscribe<View>(
				matchId,
				userId,
				(view) => {
					views.push(view);
				},
				{ onReady, onError: (error) => errors.push(error) },
			),
		);
		await vi.waitFor(() => expect(onReady).toHaveBeenCalled());
		return { views, errors, onReady };
	};
	return { bame, fetch, as, matchId, move, assign, stored, watch };
}

const forbidden = { code: 'FORBIDDEN' };

describe('handing a seat to someone else', () => {
	it('moves the whole seat to the new user, and the others play on', async () => {
		const { as, matchId, move, assign, watch } = await serve();
		const alice = await watch('alice');
		const bob = await watch('bob');
		expect(await assign('alice', 'carol')).toEqual({ ok: true, version: 2 });

		await vi.waitFor(() =>
			expect(alice.errors).toEqual([expect.objectContaining(forbidden)]),
		);
		const before = alice.views.length;
		await expect(as('alice').matches.get(matchId, 'alice')).rejects.toThrow();
		expect(await move('alice', 'draw').catch((error) => error)).toMatchObject(
			forbidden,
		);
		await expect(
			as('alice').presence.get(matchPresenceScope(matchId)),
		).rejects.toMatchObject(forbidden);
		expect(await as('alice').matches.list({ userId: 'alice' })).toEqual([]);

		const carol = await watch('carol');
		expect(carol.views.at(-1)).toMatchObject({
			playerId: 'alice',
			state: { hand: 'secret-alice' },
		});
		expect(
			await as('carol').matches.list({
				userId: 'carol',
				waitingForUserId: 'carol',
			}),
		).toMatchObject([{ id: matchId, playerId: 'alice' }]);
		expect(await move('carol', 'draw')).toMatchObject({
			ok: true,
			view: { playerId: 'alice', state: { drawn: 1, hand: 'secret-alice' } },
		});
		expect(await move('bob', 'draw')).toMatchObject({ ok: true });
		await vi.waitFor(() => {
			expect(carol.views.at(-1)?.state.drawn).toBe(2);
			expect(bob.views.at(-1)).toMatchObject({
				playerId: 'bob',
				players: [
					{ id: 'alice', index: 0, userId: 'carol' },
					{ id: 'bob', index: 1 },
				],
				state: { drawn: 2, hand: 'secret-bob' },
			});
		});
		expect(alice.views).toHaveLength(before);
		// Rules see seats, never who controls them.
		expect(carol.views.at(-1)?.state.seen).not.toContain('carol');
	});

	it('turns open streams into what each user may see now', async () => {
		const { bame, matchId, move, assign, watch } = await serve({
			canSpectate: () => true,
		});
		const alice = await watch('alice');
		const carol = await watch('carol');
		const local = [await watch('alice', bame), await watch('carol', bame)];
		expect(carol.views.at(-1)?.state.hand).toBeNull();
		await assign('alice', 'carol');
		await move('carol', 'draw');
		await vi.waitFor(() => {
			for (const { views } of [alice, local[0]])
				expect(views.at(-1)).toMatchObject({
					playerId: null,
					state: { drawn: 1, hand: null },
				});
			for (const { views } of [carol, local[1]])
				expect(views.at(-1)).toMatchObject({
					playerId: 'alice',
					state: { drawn: 1, hand: 'secret-alice' },
				});
		});
		for (const { views } of [alice, local[0]])
			for (const view of views)
				if (view.version > 1) expect(view.state.hand).toBeNull();
		for (const { errors, onReady } of [alice, carol]) {
			expect(errors).toEqual([]);
			expect(onReady).toHaveBeenCalledOnce();
		}
		await vi.waitFor(async () => {
			const { entries } = await bame.presence.get(matchPresenceScope(matchId));
			expect(entries.alice?.status).toBe('offline');
			expect(entries.carol).toBeUndefined();
		});
	});

	it('never mixes up a seat with the user who has the same ID', async () => {
		const { as, matchId, move, assign } = await serve();
		expect(await assign('alice', 'bob')).toMatchObject({
			ok: false,
			code: 'ALREADY_SEATED',
		});
		await assign('alice', 'carol');
		// Alice, who has no seat now, continues for Bob.
		expect(await assign('bob', 'alice')).toMatchObject({ ok: true });
		await expect(as('bob').matches.get(matchId, 'bob')).rejects.toMatchObject(
			forbidden,
		);
		expect(await as('alice').matches.get(matchId, 'alice')).toMatchObject({
			playerId: 'bob',
			state: { hand: 'secret-bob' },
		});
		expect(await move('alice', 'draw')).toMatchObject({
			ok: false,
			code: 'NOT_YOUR_TURN',
		});
		// And Bob for Alice: a full swap.
		await assign('alice', 'bob');
		expect(await move('bob', 'draw')).toMatchObject({
			ok: true,
			view: { playerId: 'alice', state: { hand: 'secret-alice' } },
		});
		expect(await move('alice', 'draw')).toMatchObject({
			ok: true,
			view: { playerId: 'bob', state: { hand: 'secret-bob' } },
		});
	});

	it('gives the seat back without leaving a trace', async () => {
		const { assign, stored } = await serve();
		const { players } = await stored();
		await assign('alice', 'carol');
		await assign('alice', 'alice');
		expect((await stored()).players).toStrictEqual(players);
		const { version } = await stored();
		expect(await assign('alice', 'alice')).toEqual({ ok: true, version });
		expect((await stored()).version).toBe(version);
	});

	it('refuses remote calls, unknown or eliminated seats and finished matches', async () => {
		const { fetch, assign, move, stored, matchId, as } = await serve({
			players: ['alice', 'bob', 'dave'],
		});
		const response = await fetch(
			new Request(url, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: 'Bearer alice',
				},
				body: JSON.stringify({
					service: 'matches',
					method: 'assignSeat',
					args: [{ matchId, playerId: 'bob', userId: 'eve' }],
				}),
			}),
		);
		expect(response.status).toBe(400);
		expect((await stored()).version).toBe(1);
		expect(as('alice').matches).not.toHaveProperty('assignSeat');

		const codeOf = async (playerId: string, userId = 'eve') => {
			const result = await assign(playerId, userId);
			return result.ok ? 'ok' : result.code;
		};
		expect(await codeOf('eve')).toBe('UNKNOWN_PLAYER');
		expect(await codeOf('alice', '')).toBe('INVALID_REQUEST');
		await as('dave').matches.forfeit({ userId: 'dave', matchId });
		expect(await codeOf('dave')).toBe('PLAYER_ELIMINATED');
		await move('alice', 'win');
		expect(await codeOf('bob')).toBe('MATCH_FINISHED');
	});

	it('keeps each user their own request receipts', async () => {
		const { move, assign, stored } = await serve();
		await move('alice', 'draw', 'request-1');
		await move('bob', 'draw');
		await assign('alice', 'carol');
		await expect(move('alice', 'draw', 'request-1')).resolves.toMatchObject(
			forbidden,
		);
		// Carol's request with the same ID is judged on its own, not answered from Alice's.
		expect(await move('carol', 'draw', 'request-1')).toMatchObject({
			ok: false,
			code: 'CONFLICT',
			error: expect.stringContaining('Match changed'),
		});
		expect((await stored()).state.drawn).toBe(2);
	});

	it('does not disturb players who are answering a question', async () => {
		const { bame, as, move, matchId, assign } = await serve({
			players: ['alice', 'bob', 'dave'],
		});
		await move('alice', 'ask');
		const { version } = (await bame.matches.get(matchId, 'bob')) as MatchView;
		await assign('dave', 'carol');
		const answer = (userId: string) =>
			as(userId).matches.move({
				userId,
				matchId,
				move: 'answer',
				requestId: `answer-${userId}`,
				expectedVersion: version,
			});
		expect(await answer('bob')).toMatchObject({ ok: true });
		// Decided before Carol could see the seat's cards.
		expect(await answer('carol')).toMatchObject({ code: 'CONFLICT' });
		expect(await move('carol', 'answer')).toMatchObject({ ok: true });
	});

	it('alerts whoever controls the seat', async () => {
		const hooked: GameNotification[] = [];
		const { as, move, assign } = await serve({
			hooks: { onNotify: (n) => void hooked.push(n) },
		});
		const received: Record<string, string[]> = { bob: [], carol: [] };
		for (const userId of ['bob', 'carol']) {
			const onReady = vi.fn();
			cleanups.push(
				as(userId).matches.subscribeNotifications(
					userId,
					(n) => {
						received[userId].push(n.type);
					},
					{ onReady },
				),
			);
			await vi.waitFor(() => expect(onReady).toHaveBeenCalled());
		}
		await assign('bob', 'carol');
		await move('alice', 'poke');
		await move('alice', 'draw');
		await assign('bob', 'dave');
		await vi.waitFor(() =>
			expect(received).toEqual({ bob: [], carol: ['poke', 'your_turn'] }),
		);
		expect(hooked.map((n) => [n.type, n.toPlayerIds, n.toUserIds])).toEqual([
			['poke', ['bob'], ['carol']],
			['your_turn', ['bob'], ['carol']],
			['your_turn', ['bob'], ['dave']],
		]);
	});

	it('credits the result to whoever controls the seat at the end', async () => {
		const { bame, move, assign, stored } = await serve();
		await move('alice', 'draw');
		await move('bob', 'draw');
		await assign('alice', 'carol');
		await move('carol', 'win');
		expect((await stored()).result).toMatchObject({ winner: 'alice' });
		const stats = async () =>
			(await bame.profiles.list()).map(({ id, stats, statsByGame }) => [
				id,
				stats.wins,
				stats.losses,
				statsByGame?.[cards.name].totalScore,
			]);
		const expected = [
			['carol', 1, 0, 7],
			['bob', 0, 1, 0],
		];
		expect(await stats()).toEqual(expected);
		await bame.profiles.rebuildStats();
		expect(await stats()).toEqual(expected);
	});

	it('survives undo, replay, forks, snapshots and loading', async () => {
		const { bame, as, move, assign, stored, matchId } = await serve({
			allowMatchLoad: true,
		});
		await move('alice', 'draw');
		await assign('alice', 'carol');
		expect((await stored()).history).toHaveLength(1);
		// The seat made the last move, so its new user may take it back.
		expect(
			await as('carol').matches.undo({ userId: 'carol', matchId }),
		).toMatchObject({ ok: true, view: { playerId: 'alice' } });
		await move('carol', 'draw');

		const match = await stored();
		const { players } = match;
		expect(players[0]).toEqual({ id: 'alice', index: 0, userId: 'carol' });
		expect(checkReplayConsistency(cards, match)).toEqual({ ok: true });
		expect(forkMatch(cards, match, 0).players).toEqual(players);
		const snapshot = exportSnapshot(cards, match);
		const changed = { ...snapshot, rulesVersion: 'older' };
		for (const [source, via] of [
			[snapshot, 'replay'],
			[changed, 'state'],
		] as const)
			expect(importSnapshot(cards, source)).toMatchObject({
				via,
				match: { players },
			});
		await bame.matches.load(match as Match);
		expect((await stored()).players).toEqual(players);
		expect(await bame.matches.get(matchId, 'carol')).toMatchObject({
			playerId: 'alice',
		});
	});
});
