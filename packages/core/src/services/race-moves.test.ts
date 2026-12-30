import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	defineGame,
	type GameResult,
	invalid,
	type MatchView,
	type MoveContext,
} from '../engine/index.js';
import { checkReplayConsistency } from '../testing/index.js';
import { createBame } from './create-bame.js';
import { startLobbyMatch } from './lobbies.js';
import { createBameClient, createBameHandler } from './network.js';

const players = Array.from({ length: 8 }, (_, i) => `p${i}`);

interface SnapState {
	card: number;
	takenBy: string | null;
	bids: string[];
	answers: string[];
	over: boolean;
}

const answer = (ctx: MoveContext<SnapState>) => {
	ctx.state.answers.push(ctx.player.id);
	ctx.waitFor((ctx.turn.waitingFor ?? []).filter((id) => id !== ctx.player.id));
	return ctx.keepTurn();
};

const snap = defineGame({
	name: 'snap',
	players: { min: 2, max: 8 },
	turn: { raceMoves: ['grab', 'bid', 'raise', 'raceAnswer'] },
	setup: (): SnapState => ({
		card: 1,
		takenBy: null,
		bids: [],
		answers: [],
		over: false,
	}),
	moves: {
		flip: ({ state }) => {
			state.card += 1;
			state.takenBy = null;
		},
		grab: ({ state, player }, card: number) => {
			if (card !== state.card) return invalid({ code: 'CARD_GONE' });
			if (state.takenBy) return invalid({ code: 'TAKEN' });
			state.takenBy = player.id;
		},
		bid: ({ state, player }) => {
			state.bids.push(player.id);
		},
		ask: ({ waitFor }) => waitFor(['p1', 'p2', 'p3']),
		answer,
		raceAnswer: answer,
		raise: ({ state, player, waitFor }) => {
			state.bids.push(player.id);
			waitFor(['p1', 'p2', 'p3'], { newQuestion: true });
		},
		knockOut: ({ eliminate }, id: string) => eliminate(id),
		finish: ({ state }) => {
			state.over = true;
		},
	},
	endIf: ({ state }): GameResult | undefined =>
		state.over ? { draw: true } : undefined,
	turnTimeout: {
		ms: 10_000,
		bank: { ms: 60_000 },
		action: () => 'forfeit',
	},
});

async function start() {
	const bame = createBame({ games: [snap], allowMatchLoad: true });
	const handler = createBameHandler(bame, { unsafeTrustClientIds: true });
	const client = createBameClient({
		url: 'http://localhost/api/bame',
		fetch: (input, init) => handler.fetch(new Request(input, init)),
	});
	const { id: matchId } = await startLobbyMatch(bame.lobbies, {
		game: snap.name,
		players,
		config: undefined,
	});
	/** Send a move from a client that last saw `expectedVersion`. */
	const act = (
		userId: string,
		move: keyof typeof snap.moves,
		expectedVersion: number,
		args: unknown[] = [],
		requestId = crypto.randomUUID() as string,
	) =>
		client.matches.move({
			userId,
			matchId,
			move,
			args,
			expectedVersion,
			requestId,
		});
	const get = async () =>
		(await bame.matches.get(matchId, 'p0')) as MatchView<SnapState>;
	return { bame, matchId, act, get };
}

afterEach(() => vi.useRealTimers());

describe('race moves', () => {
	it('gives a grab to exactly one of eight players and refuses the rest by the rules', async () => {
		const { bame, matchId, act, get } = await start();
		const results = await Promise.all(
			players.map((id) => act(id, 'grab', 1, [1])),
		);
		const winner = players[results.findIndex((r) => r.ok)];
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.flatMap((r) => (r.ok ? [] : [r.code]))).toEqual(
			Array(7).fill('TAKEN'),
		);
		const view = await get();
		expect(view.state.takenBy).toBe(winner);
		expect(view.turn).toMatchObject({ currentPlayerId: 'p0', movesMade: 0 });

		// Ordinary moves of the same game still need the current version.
		expect(await act('p0', 'flip', 1)).toMatchObject({ code: 'CONFLICT' });
		expect(await act('p0', 'flip', view.version)).toMatchObject({ ok: true });
		// A tap on the previous card does not take the new one.
		expect(await act('p5', 'grab', view.version, [1])).toMatchObject({
			code: 'CARD_GONE',
		});
		const match = await bame.matches.getFull(matchId);
		expect(match && checkReplayConsistency(snap, match as never)).toMatchObject(
			{ ok: true },
		);
	});

	it('processes every one of many simultaneous moves that all succeed, each once', async () => {
		const { act, get } = await start();
		const taps = players.flatMap((id) => [id, id]);
		const results = await Promise.all(taps.map((id) => act(id, 'bid', 1)));
		expect(results.map((r) => r.ok)).toEqual(taps.map(() => true));
		expect((await get()).state.bids.sort()).toEqual(taps);

		const repeat = () => act('p3', 'bid', 1, [], 'same-request');
		expect(await repeat()).toMatchObject({ ok: true, duplicate: false });
		expect(await repeat()).toMatchObject({ ok: true, duplicate: true });
		expect((await get()).state.bids).toHaveLength(taps.length + 1);
	});

	it('refuses versions from the future, finished matches and anyone without a seat in play', async () => {
		const { bame, matchId, act, get } = await start();
		expect(await act('p1', 'bid', 2)).toMatchObject({ code: 'CONFLICT' });
		await bame.matches.assignSeat({ matchId, playerId: 'p1', userId: 'sub' });
		expect(await act('p1', 'bid', 1)).toMatchObject({ code: 'FORBIDDEN' });
		expect(await act('sub', 'bid', 1)).toMatchObject({ ok: true });
		expect((await get()).state.bids).toEqual(['p1']);
		await act('p0', 'knockOut', (await get()).version, ['p2']);
		expect(await act('p2', 'bid', 1)).toMatchObject({
			code: 'PLAYER_ELIMINATED',
		});
		const { version, turn } = await get();
		expect(turn.currentPlayerId).toBe('p1');
		await act('sub', 'finish', version);
		expect(await act('p3', 'bid', 1)).toMatchObject({ code: 'MATCH_FINISHED' });
	});

	it('leaves the answers others are preparing valid unless it asks something new', async () => {
		const { act, get } = await start();
		await act('p0', 'ask', 1);
		const { version } = await get();
		await act('p7', 'bid', 1);
		await act('p1', 'bid', 1);
		expect(await act('p1', 'answer', version)).toMatchObject({ ok: true });
		expect(await act('p2', 'raceAnswer', 1)).toMatchObject({ ok: true });
		expect((await get()).turn.waitingFor).toEqual(['p3']);
		await act('p7', 'raise', 1);
		expect(await act('p3', 'answer', version)).toMatchObject({
			code: 'CONFLICT',
		});
		expect(await act('p3', 'answer', (await get()).version)).toMatchObject({
			ok: true,
		});
	});

	it('keeps every clock running as it was', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const { act, get } = await start();
		const { deadline } = await get();
		const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
		later(4000);
		await act('p5', 'bid', 1);
		const onTurn = await get();
		expect(onTurn.deadline).toBe(deadline);
		expect(onTurn.banks).toMatchObject({ p0: 56_000, p5: 60_000 });

		await act('p0', 'ask', onTurn.version);
		const asked = await get();
		later(3000);
		await act('p5', 'bid', 1);
		await act('p1', 'bid', 1);
		await act('p0', 'bid', 1);
		const after = await get();
		expect(after.deadline).toBe(asked.deadline);
		expect(after.banks).toMatchObject({
			p0: 56_000,
			p1: 57_000,
			p2: 57_000,
			p5: 60_000,
		});
	});
});
