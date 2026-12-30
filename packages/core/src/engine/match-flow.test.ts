import { describe, expect, it } from 'vitest';
import { checkReplayConsistency, simulate } from '../testing/index.js';
import {
	createMatch,
	defineGame,
	forfeitMatch,
	type MoveContext,
	replayMatch,
	restoreMatch,
	undoMove,
} from './index.js';

interface BillState {
	hands: Record<string, number[]>;
	discard: number[];
	passed: string[];
	phase: 'play' | 'bill';
	log: string[];
}

/** Take turns; asking for the bill waits for everyone to pass. */
const pass = (ctx: MoveContext<BillState>) => {
	const { state, player, turn, players } = ctx;
	if (ctx.timedOut) state.log.push(`${player.id} ran out of time`);
	if (state.phase === 'play') return;
	state.passed.push(player.id);
	const left = players.filter(
		(p) => !state.passed.includes(p.id) && !turn.eliminated?.includes(p.id),
	);
	if (left.length > 0) {
		ctx.waitFor(left.map((p) => p.id));
		return;
	}
	state.phase = 'play';
	ctx.waitFor(null);
	return ctx.endTurn();
};

const bill = defineGame({
	name: 'bill',
	players: { min: 2, max: 8 },
	setup: ({ players, random }): BillState => ({
		hands: Object.fromEntries(
			players.map((p) => [p.id, [random.int(1, 9), random.int(1, 9)]]),
		),
		discard: [],
		passed: [],
		phase: 'play',
		log: [],
	}),
	turn: { allowUndo: true },
	moves: {
		pass,
		ask: ({ state, waitFor }) => {
			state.phase = 'bill';
			state.passed = [];
			waitFor('all');
		},
	},
	onForfeit: ({ state, player, turn, waitFor, endTurn, random }) => {
		state.discard.push(...random.shuffle(state.hands[player.id]));
		delete state.hands[player.id];
		if (
			state.phase === 'bill' &&
			!turn.waitingFor?.some((id) => id !== player.id)
		) {
			state.phase = 'play';
			waitFor(null);
			return endTurn();
		}
	},
	turnTimeout: { ms: 1000, action: () => ({ move: 'pass' }) },
});

const players = ['a', 'b', 'c', 'd'];

describe('firstTurn', () => {
	const starting = (first: { playerId?: string; waitFor?: string[] | 'all' }) =>
		defineGame({
			name: 'starting',
			players: { min: 2, max: 4 },
			setup: () => ({ first }),
			moves: { go: () => {} },
			firstTurn: ({ state }) => state.first,
		});

	it('lets the game choose who starts, and rebuilds the same start on replay', () => {
		const game = defineGame({
			name: 'random-start',
			players: { min: 2, max: 4 },
			setup: () => ({}),
			moves: { go: () => {} },
			firstTurn: ({ players, random }) => ({
				playerId: random.pick(players).id,
			}),
		});
		const starters = new Set<string>();
		for (let i = 0; i < 40; i++) {
			const sim = simulate(game, { players, seed: `s${i}` });
			const { currentPlayerId, currentPlayerIndex } = sim.turn;
			expect(players[currentPlayerIndex]).toBe(currentPlayerId);
			starters.add(currentPlayerId);
			sim.move(currentPlayerId, 'go');
			expect(sim.turn.currentPlayerId).toBe(
				players[(currentPlayerIndex + 1) % 4],
			);
			expect(checkReplayConsistency(game, sim.match)).toEqual({ ok: true });
		}
		expect([...starters].sort()).toEqual(players);
	});

	it('can open waiting on everyone and rejects unknown players', () => {
		const open = createMatch(starting({ waitFor: 'all' }), { players });
		expect(open.turn).toMatchObject({
			currentPlayerId: 'a',
			waitingFor: players,
		});
		expect(() =>
			createMatch(starting({ playerId: 'nobody' }), { players }),
		).toThrow('firstTurn chose unknown player "nobody"');
		expect(() =>
			createMatch(starting({ waitFor: ['nobody'] }), { players }),
		).toThrow('firstTurn chose unknown player "nobody"');
	});
});

describe('onForfeit', () => {
	it('continues without the leaver, passes their turn on and stays replayable', () => {
		const sim = simulate(bill, { players });
		const hand = [...sim.state.hands.a];
		expect(sim.forfeit('a').ok).toBe(true);
		expect(sim.status).toBe('active');
		expect(sim.turn).toMatchObject({
			currentPlayerId: 'b',
			eliminated: ['a'],
		});
		expect([...sim.state.discard].sort()).toEqual(hand.sort());
		expect(sim.move('a', 'pass')).toMatchObject({ code: 'PLAYER_ELIMINATED' });
		// Leaving out of turn does not take the turn from its owner.
		sim.forfeit('d');
		expect(sim.turn.currentPlayerId).toBe('b');
		sim.move('b', 'pass');
		sim.move('c', 'pass');
		expect(sim.turn.currentPlayerId).toBe('b');
		expect(checkReplayConsistency(bill, sim.match)).toEqual({ ok: true });

		sim.forfeit('b');
		expect(sim.result).toMatchObject({
			winner: 'c',
			rankings: ['c', 'b', 'd', 'a'],
		});
		expect(checkReplayConsistency(bill, sim.match)).toEqual({ ok: true });
	});

	it('stops waiting for a leaver, including the last one everybody waited for', () => {
		const sim = simulate(bill, { players });
		sim.move('a', 'ask');
		sim.forfeit('c');
		expect(sim.turn.waitingFor).toEqual(['a', 'b', 'd']);
		sim.move('a', 'pass');
		sim.move('b', 'pass');
		sim.forfeit('d');
		expect(sim.state.phase).toBe('play');
		expect(sim.turn).toMatchObject({ currentPlayerId: 'b' });
		expect(sim.turn.waitingFor).toBeUndefined();
	});

	it('cannot be undone, and still ends the match without the hook or under old rules', () => {
		const sim = simulate(bill, { players });
		sim.forfeit('a');
		expect(undoMove(bill, sim.match, 'a')).toMatchObject({
			code: 'UNDO_FORBIDDEN',
		});
		const { onForfeit: _, ...withoutHook } = bill;
		const match = createMatch(bill, { players });
		for (const [game, current] of [
			[withoutHook, match],
			[bill, { ...match, rulesVersion: 'older' }],
		] as const)
			expect(forfeitMatch(game, current, 'a')).toMatchObject({
				match: {
					status: 'finished',
					result: { winner: null, reason: 'a forfeited' },
				},
			});
	});
});

describe('onForfeit with one player left', () => {
	const rescue = defineGame({
		name: 'rescue',
		players: { min: 2, max: 4 },
		setup: () => ({ abandoned: false }),
		moves: { go: () => {} },
		onForfeit: ({ state }) => {
			state.abandoned = true;
		},
		endIf: ({ state }) =>
			state.abandoned ? { winners: [], reason: 'abandoned' } : undefined,
	});

	it('lets endIf decide, so leaving a co-op game does not make the partner win', () => {
		const sim = simulate(rescue, { players: ['a', 'b'] });
		sim.forfeit('a');
		expect(sim.status).toBe('finished');
		expect(sim.result).toEqual({ winners: [], reason: 'abandoned' });
		expect(checkReplayConsistency(rescue, sim.match)).toEqual({ ok: true });
	});

	it('makes the last player win when endIf gives no result, keeping what the hook did', () => {
		const sim = simulate(bill, { players: ['a', 'b'] });
		const hand = [...sim.state.hands.a];
		sim.forfeit('a');
		expect(sim.result).toEqual({ winner: 'b', reason: 'a forfeited' });
		expect([...sim.state.discard].sort()).toEqual(hand.sort());
		expect(sim.match.deadline).toBeUndefined();
		expect(checkReplayConsistency(bill, sim.match)).toEqual({ ok: true });
	});
});

describe('turnTimeout', () => {
	it('acts for every absent player, marks the moves and replays them', () => {
		const sim = simulate(bill, { players });
		sim.move('a', 'ask');
		sim.move('b', 'pass');
		sim.expire();
		expect(sim.state.phase).toBe('play');
		expect(sim.turn.currentPlayerId).toBe('b');
		expect(sim.state.log).toEqual([
			'a ran out of time',
			'c ran out of time',
			'd ran out of time',
		]);
		expect(sim.match.history.map((r) => r.timedOut)).toEqual([
			undefined,
			undefined,
			true,
			true,
			true,
		]);
		expect(checkReplayConsistency(bill, sim.match)).toEqual({ ok: true });
		expect(undoMove(bill, sim.match, 'd')).toMatchObject({
			code: 'UNDO_FORBIDDEN',
		});
	});

	it('keeps one clock per turn or question and restarts it for the next', () => {
		const at = (now: number) => ({ now });
		let match = createMatch(bill, { players, ...at(0) });
		expect(match.deadline).toBe(1000);
		const step = (playerId: string, move: string, timestamp: number) => {
			match = replayMatch(bill, {
				...match,
				history: [
					...match.history,
					{ turn: 0, playerId, move, args: [], timestamp },
				],
			});
			return match.deadline;
		};
		expect(step('a', 'ask', 100)).toBe(1100); // a new question
		expect(step('b', 'pass', 400)).toBe(1100); // answers do not extend it
		expect(step('c', 'pass', 500)).toBe(1100);
		step('a', 'pass', 600);
		expect(step('d', 'pass', 700)).toBe(1700); // the next turn
		const undone = undoMove(bill, match, 'd', 5000);
		expect(undone.ok && undone.match.deadline).toBe(6000);
		const { deadline: _, ...raw } = match;
		expect(restoreMatch(bill, { ...raw, now: 9000 }).deadline).toBe(10_000);
	});

	it('gives a player another period when their timed-out move keeps the turn', () => {
		const game = defineGame({
			name: 'two-moves',
			players: 2,
			setup: () => ({ n: 0 }),
			turn: { movesPerTurn: 2 },
			moves: {
				add: ({ state }) => {
					state.n += 1;
				},
			},
			turnTimeout: { ms: 1000, action: () => ({ move: 'add' }) },
		});
		const sim = simulate(game);
		sim.expire();
		expect(sim.turn).toMatchObject({ currentPlayerId: 'p1', movesMade: 1 });
		sim.expire();
		expect(sim.turn.currentPlayerId).toBe('p2');
	});

	it('can forfeit the absent player and can be switched off by the config', () => {
		const game = defineGame({
			name: 'chess-clock',
			players: 2,
			setup: (_: { config: { seconds?: number } }) => ({}),
			moves: { go: () => {} },
			turnTimeout: {
				ms: ({ config }) => {
					const { seconds } = config as { seconds?: number };
					return seconds ? seconds * 1000 : undefined;
				},
				action: () => 'forfeit',
			},
		});
		const timed = simulate(game, { config: { seconds: 5 } as never });
		timed.expire();
		expect(timed.result).toEqual({ winner: 'p2', reason: 'p1 forfeited' });
		const untimed = simulate(game, { config: {} as never });
		expect(untimed.match).not.toHaveProperty('deadline');
		expect(() => untimed.expire()).toThrow('No turn timeout is running');
	});
});
