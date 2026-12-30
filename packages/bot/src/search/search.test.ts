import { createGameRandom, defineGame, invalid, simulate } from '@bame/core';
import { describe, expect, it, vi } from 'vitest';
import type { BotMove } from '../step.js';
import { createCoreModel, matchFromView, resultValue } from './core-model.js';
import { expectimax } from './expectimax.js';
import { flatMonteCarlo } from './flat-mc.js';
import { mcts } from './mcts.js';
import {
	createBudget,
	type ForwardModel,
	greedyPolicy,
	rankedSearchActions,
} from './model.js';

// --- Nim: take 1-3 sticks, whoever takes the last stick wins. --------------
const nim = defineGame({
	name: 'nim-search',
	players: 2,
	setup: ({ config }: { config: { sticks: number } | undefined }) => ({
		sticks: config?.sticks ?? 10,
	}),
	moves: {
		take: ({ state }, n: number) => {
			if (n < 1 || n > 3 || n > state.sticks) return invalid('bad take');
			state.sticks -= n;
		},
	},
	endIf: ({ state, player }) =>
		state.sticks === 0 ? { winner: player.id } : undefined,
});

const nimModel = createCoreModel({
	game: nim,
	actions: (match) =>
		[1, 2, 3]
			.filter((n) => n <= match.state.sticks)
			.map((n) => ({ move: 'take', args: [n] })),
	evaluate: () => 0.5,
});
const nimMatch = (sticks: number) =>
	simulate(nim, { config: { sticks }, seed: 'nim' }).match;
type NimMatch = Parameters<typeof nimModel.apply>[0];

// --- Tic-tac-toe -----------------------------------------------------------
type Cell = 'X' | 'O' | null;
const lines = [
	[0, 1, 2],
	[3, 4, 5],
	[6, 7, 8],
	[0, 3, 6],
	[1, 4, 7],
	[2, 5, 8],
	[0, 4, 8],
	[2, 4, 6],
];
const winnerOf = (board: Cell[]) =>
	lines.find(
		([a, b, c]) => board[a] && board[a] === board[b] && board[a] === board[c],
	);
const ttt = defineGame({
	name: 'ttt-search',
	players: 2,
	setup: (): { board: Cell[] } => ({ board: Array(9).fill(null) }),
	moves: {
		place: ({ state, player }, cell: number) => {
			if (state.board[cell] !== null) return invalid('taken');
			state.board[cell] = player.index === 0 ? 'X' : 'O';
		},
	},
	endIf: ({ state, player }) =>
		winnerOf(state.board)
			? { winner: player.id }
			: state.board.every(Boolean)
				? { draw: true }
				: undefined,
});
const tttModel = createCoreModel({
	game: ttt,
	actions: (match) =>
		match.state.board.flatMap((cell, i) =>
			cell === null ? [{ move: 'place', args: [i] }] : [],
		),
	evaluate: () => 0.5,
});
function tttMatch(moves: number[]) {
	const sim = simulate(ttt, { seed: 'ttt' });
	for (const cell of moves) {
		const outcome = sim.move(sim.turn.currentPlayerId, 'place', cell);
		if (!outcome.ok) throw new Error(outcome.error);
	}
	return sim.match;
}

// --- Dice: "safe" banks 3 points, "gamble" rolls a d6 and scores 12 only on a 6.
const dice = defineGame({
	name: 'dice-search',
	players: 1,
	setup: () => ({ score: 0, done: false }),
	moves: {
		safe: ({ state }) => {
			state.score = 3;
			state.done = true;
		},
		gamble: ({ state, random }) => {
			state.score = random.int(1, 6) === 6 ? 12 : 0;
			state.done = true;
		},
	},
	endIf: ({ state }) => (state.done ? { draw: true } : undefined),
});
// Score-based terminal valuation reads the final state directly.
const diceModel = (reseed?: boolean) =>
	createCoreModel({
		game: dice,
		actions: () => [{ move: 'safe' }, { move: 'gamble' }],
		evaluate: (view) => view.state.score,
		terminal: (_result, _player, match) => match.state.score,
		reseed,
	});

describe('resultValue', () => {
	it('maps winners, rankings and draws onto the value scale', () => {
		expect(resultValue({ winner: 'a' }, 'a')).toBe(1);
		expect(resultValue({ winner: 'a' }, 'b')).toBe(0);
		expect(resultValue({ draw: true }, 'a')).toBe(0.5);
		expect(resultValue({ winner: null, rankings: ['b', 'c', 'a'] }, 'c')).toBe(
			0.5,
		);
		expect(resultValue({ winner: null, rankings: ['b', 'c', 'a'] }, 'a')).toBe(
			0,
		);
		expect(resultValue({ winner: 'a' }, 'a', { win: 100 })).toBe(100);
		expect(resultValue(undefined, 'a')).toBe(0.5);
		const shared = { winners: ['a', 'b'], rankings: ['a', 'b', 'c'] };
		expect(['a', 'b', 'c'].map((id) => resultValue(shared, id))).toEqual([
			1, 1, 0,
		]);
		expect(resultValue({ winners: [] }, 'a')).toBe(0);
	});
});

describe('createCoreModel', () => {
	it('runs real engine transitions without mutating or growing history', () => {
		const root = nimMatch(5);
		const random = createGameRandom('m');
		expect(nimModel.actor(root)).toBe('p1');
		expect(nimModel.actions(root)).toHaveLength(3);
		const next = nimModel.apply(root, { move: 'take', args: [2] }, random);
		expect(next?.state.sticks).toBe(3);
		expect(next?.turn.currentPlayerId).toBe('p2');
		expect(next?.history).toHaveLength(1);
		expect(root.state.sticks).toBe(5);
		expect(
			nimModel.apply(root, { move: 'take', args: [4] }, random),
		).toBeNull();
		const won = nimModel.apply(
			nimModel.apply(root, { move: 'take', args: [2] }, random) as NimMatch,
			{ move: 'take', args: [3] },
			random,
		) as NimMatch;
		expect(nimModel.actor(won)).toBeNull();
		expect(nimModel.evaluate(won, 'p2')).toBe(1);
		expect(nimModel.evaluate(won, 'p1')).toBe(0);
	});

	it('rebuilds a searchable match from a projected view', () => {
		const sim = simulate(nim, { config: { sticks: 7 } });
		const match = matchFromView(nim, sim.view('p1'), {
			state: sim.view('p1').state,
			config: { sticks: 7 },
		});
		const next = nimModel.apply(
			match,
			{ move: 'take', args: [3] },
			createGameRandom('v'),
		);
		expect(next?.state.sticks).toBe(4);
	});

	it('reports which transitions drew engine randomness', () => {
		const model = diceModel(true);
		const root = simulate(dice).match;
		const random = createGameRandom('sampled');
		const safe = model.apply(root, { move: 'safe' }, random);
		const gamble = model.apply(root, { move: 'gamble' }, random);
		expect(safe && model.sampled?.(safe)).toBe(false);
		expect(gamble && model.sampled?.(gamble)).toBe(true);
		const fixed = diceModel(false);
		const replayed = fixed.apply(root, { move: 'gamble' }, random);
		expect(replayed && fixed.sampled?.(replayed)).toBe(false);
	});

	it('reseeds chance so search cannot peek at the real RNG stream', () => {
		// Find a match seed whose real next die roll is a 6.
		let seed = 0;
		for (; ; seed++) {
			const sim = simulate(dice, { seed: `s${seed}` });
			sim.move('p1', 'gamble');
			if (sim.state.score === 12) break;
		}
		const root = simulate(dice, { seed: `s${seed}` }).match;
		const peeking = expectimax(diceModel(false), root, { depth: 1 });
		expect(peeking.action).toEqual({ move: 'gamble' });
		const fair = expectimax(diceModel(true), root, {
			depth: 1,
			chanceSamples: 600,
			random: 'fair',
		});
		expect(fair.action).toEqual({ move: 'safe' });
		const gamble = fair.stats.find((s) => s.key.includes('gamble'));
		expect(gamble?.value).toBeGreaterThan(1);
		expect(gamble?.value).toBeLessThan(3);
	});
});

describe('expectimax', () => {
	it('solves Nim positions with iterative deepening', () => {
		for (const [sticks, best] of [
			[5, 1],
			[6, 2],
			[7, 3],
		]) {
			const result = expectimax(nimModel, nimMatch(sticks), { depth: 5 });
			expect(result.action).toEqual({ move: 'take', args: [best] });
			expect(result.value).toBe(1);
			expect(result.depth).toBe(5);
		}
	});

	it('returns the deepest completed depth when the node budget runs out', () => {
		const result = expectimax(nimModel, nimMatch(30), {
			depth: 20,
			budget: { nodes: 200 },
		});
		expect(result.depth).toBeGreaterThanOrEqual(1);
		expect(result.depth).toBeLessThan(20);
		expect(result.action).toBeDefined();
	});

	it('averages exact chance outcomes', () => {
		type S = { score: number | null };
		const model: ForwardModel<S, 'safe' | 'gamble' | 'double'> = {
			actor: (s) => (s.score === null ? 'me' : null),
			actions: () => ['safe', 'gamble', 'double'],
			apply: (_s, a) => ({ score: a === 'safe' ? 3 : 0 }),
			outcomes: (_s, a) =>
				a === 'safe'
					? undefined
					: Array.from({ length: 6 }, (_, i) => ({
							probability: 1 / 6,
							state: {
								score: a === 'gamble' ? (i === 5 ? 12 : 0) : (i + 1) * 1.5,
							},
						})),
			evaluate: (s) => s.score ?? 0,
		};
		const result = expectimax(model, { score: null }, { depth: 1 });
		expect(result.action).toBe('double'); // EV 5.25 > 3 > 2
		expect(result.stats.map((s) => s.action)).toEqual([
			'double',
			'safe',
			'gamble',
		]);
		expect(result.stats.map((s) => s.value)).toEqual([
			expect.closeTo(5.25),
			3,
			expect.closeTo(2),
		]);
	});

	it('models opponents as paranoid or uniformly random', () => {
		// Root: "bold" leads to an opponent choice between 10 and -10,
		// "careful" to an opponent choice between 1 and 1.
		type S = { path: string[] };
		const model: ForwardModel<S, string> = {
			actor: (s) =>
				s.path.length === 0 ? 'me' : s.path.length === 1 ? 'you' : null,
			actions: (s) => (s.path.length === 0 ? ['bold', 'careful'] : ['x', 'y']),
			apply: (s, a) => ({ path: [...s.path, a] }),
			evaluate: (s) =>
				s.path[0] === 'bold' ? (s.path[1] === 'x' ? 10 : -10) : 1,
		};
		expect(expectimax(model, { path: [] }, { depth: 2 }).action).toBe(
			'careful',
		);
		expect(
			expectimax(model, { path: [] }, { depth: 2, opponents: 'average' })
				.action,
		).toBe('careful');
		const optimistic: ForwardModel<S, string> = {
			...model,
			evaluate: (s) =>
				s.path[0] === 'bold' ? (s.path[1] === 'x' ? 10 : -4) : 1,
		};
		expect(expectimax(optimistic, { path: [] }, { depth: 2 }).action).toBe(
			'careful',
		);
		expect(
			expectimax(optimistic, { path: [] }, { depth: 2, opponents: 'average' })
				.action,
		).toBe('bold');
	});

	it('returns no action on terminal roots', () => {
		const result = expectimax(nimModel, nimMatch(0 + 1), { depth: 1 });
		expect(result.action).toEqual({ move: 'take', args: [1] });
		const done = nimModel.apply(
			nimMatch(1),
			{ move: 'take', args: [1] },
			createGameRandom('t'),
		);
		expect(expectimax(nimModel, done as NimMatch).action).toBeUndefined();
	});
});

describe('flatMonteCarlo', () => {
	it('finds immediate wins', () => {
		const result = flatMonteCarlo(nimModel, nimMatch(3), {
			budget: { iterations: 60 },
		});
		expect(result.action).toEqual({ move: 'take', args: [3] });
		expect(result.stats[0].value).toBe(1);
		expect(result.iterations).toBe(60);
	});

	it('is deterministic for a seed and supports round-robin', () => {
		const run = () =>
			flatMonteCarlo(tttModel, tttMatch([0, 4]), {
				budget: { iterations: 200 },
				random: 'seed',
				selection: 'round-robin',
			});
		const a = run();
		expect(run().stats).toEqual(a.stats);
		const visits = a.stats.map((s) => s.visits);
		expect(Math.max(...visits) - Math.min(...visits)).toBeLessThanOrEqual(1);
		expect(rankedSearchActions(a)).toHaveLength(7);
	});

	it('drops illegal root actions and calls determinize per rollout', () => {
		const determinize = vi.fn((m: NimMatch) => m);
		const model = {
			...nimModel,
			actions: () => [1, 2, 3, 9].map((n) => ({ move: 'take', args: [n] })),
		};
		const plain = flatMonteCarlo(model, nimMatch(5), {
			budget: { iterations: 40 },
		});
		expect(plain.stats.map((s) => s.action.args?.[0]).sort()).toEqual([
			1, 2, 3,
		]);
		flatMonteCarlo({ ...nimModel, determinize }, nimMatch(5), {
			budget: { iterations: 10 },
		});
		expect(determinize).toHaveBeenCalledTimes(10);
	});
});

describe('mcts', () => {
	it('takes immediate wins and blocks immediate losses in tic-tac-toe', () => {
		// X: 0, 1 — O: 4, 5 — X to move wins at 2.
		const win = mcts(tttModel, tttMatch([0, 4, 1, 5]), {
			budget: { iterations: 400 },
		});
		expect(win.action).toEqual({ move: 'place', args: [2] });
		// X: 0, 8 — O: 4 ... X: 0 O: 4 X: 8 O: 2 → X must block at 6.
		const block = mcts(tttModel, tttMatch([0, 4, 8, 2]), {
			budget: { iterations: 1500 },
		});
		expect(block.action).toEqual({ move: 'place', args: [6] });
	});

	it('solves small Nim positions for both players (max-n backups)', () => {
		const p1 = mcts(nimModel, nimMatch(5), { budget: { iterations: 1500 } });
		expect(p1.action).toEqual({ move: 'take', args: [1] });
		// After p1 takes 3 from 7, p2 faces 4 (lost) — any move; after 6, p2 wins with 2.
		const p2Root = nimModel.apply(
			nimMatch(9),
			{ move: 'take', args: [3] },
			createGameRandom('x'),
		);
		const p2 = mcts(nimModel, p2Root as NimMatch, {
			budget: { iterations: 1500 },
		});
		expect(nimModel.actor(p2Root as NimMatch)).toBe('p2');
		expect(p2.action).toEqual({ move: 'take', args: [2] });
	});

	it('is reproducible for a fixed seed and iteration budget', () => {
		const run = () =>
			mcts(tttModel, tttMatch([4]), {
				budget: { iterations: 300 },
				random: 'r',
			});
		expect(run()).toMatchObject({ stats: run().stats, iterations: 300 });
	});

	it('respects node and time budgets', () => {
		const nodes = mcts(tttModel, tttMatch([]), { budget: { nodes: 500 } });
		expect(nodes.nodes).toBeLessThan(500 + 20);
		let clock = 0;
		const timed = mcts(tttModel, tttMatch([]), {
			budget: { timeMs: 50 },
			now: () => {
				clock += 1;
				return clock;
			},
		});
		expect(timed.iterations).toBeGreaterThan(0);
		expect(timed.iterations).toBeLessThan(60);
	});

	it('accepts guided rollout policies', () => {
		const policy = greedyPolicy<NimMatch, BotMove>(
			(match, action) =>
				(match.state.sticks - ((action.args?.[0] as number) ?? 0)) % 4 === 0
					? 1
					: 0,
			0,
		);
		const result = mcts(nimModel, nimMatch(13), {
			budget: { iterations: 300 },
			policy,
		});
		expect(result.action).toEqual({ move: 'take', args: [1] });
	});
});

describe('createBudget', () => {
	it('falls back to defaults only when no limit is given', () => {
		const b = createBudget({}, () => 0, { iterations: 2 });
		b.countIteration();
		expect(b.exhausted()).toBe(false);
		b.countIteration();
		expect(b.exhausted()).toBe(true);
		const nodes = createBudget({ nodes: 1 }, () => 0, { iterations: 2 });
		nodes.countIteration();
		nodes.countIteration();
		expect(nodes.exhausted()).toBe(false);
		nodes.countNode();
		expect(nodes.exhausted()).toBe(true);
	});
});
