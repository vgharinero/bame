import { describe, expect, it } from 'vitest';
import {
	applyMove,
	createMatch,
	defineGame,
	type GameResult,
	type Match,
	type MoveContext,
	replayMatch,
	type SetupContext,
} from '../engine/index.js';
import { simulate } from '../testing/index.js';
import {
	createTimeline,
	defineScenario,
	diffState,
	exportSnapshot,
	forkMatch,
	importSnapshot,
	runScenario,
	ScenarioError,
} from './index.js';

interface Board {
	cells: (string | null)[];
}

const ticTacToe = defineGame({
	name: 'tic-tac-toe',
	players: 2,
	setup: (): Board => ({ cells: Array(9).fill(null) }),
	moves: {
		place: (ctx: MoveContext<Board>, cell: number) => {
			if (ctx.state.cells[cell] !== null) return ctx.invalid('Occupied');
			ctx.state.cells[cell] = ctx.player.id;
		},
	},
});

interface Walk {
	position: number;
	rolls: number[];
	scores: Record<string, number>;
}

const walk = (rulesVersion = '1', maxStep = 6) =>
	defineGame({
		name: 'walk',
		rulesVersion,
		players: { min: 2, max: 4 },
		setup: ({ players }: SetupContext): Walk => ({
			position: 0,
			rolls: [],
			scores: Object.fromEntries(players.map((p) => [p.id, 0])),
		}),
		moves: {
			roll: (ctx: MoveContext<Walk>) => {
				const roll = ctx.random.int(1, 6);
				ctx.state.rolls.push(roll);
				ctx.state.position += roll;
				ctx.state.scores[ctx.player.id] += roll;
			},
			step: (ctx: MoveContext<Walk>, n: number) => {
				if (n > maxStep) return ctx.invalid('Too far');
				ctx.state.position += n;
			},
		},
	});

function playWalk(moves: number, game = walk()) {
	const sim = simulate(game, { players: ['a', 'b', 'c'], seed: 'walk' });
	for (let i = 0; i < moves; i++) {
		const actor = sim.turn.currentPlayerId;
		const outcome =
			i % 3 === 0
				? sim.move(actor, 'step', (i % 6) + 1)
				: sim.move(actor, 'roll');
		if (!outcome.ok) throw new Error(outcome.error);
	}
	return sim.match;
}

describe('diffState', () => {
	it('emits deterministic, sorted paths with add/remove/replace', () => {
		expect(
			diffState(
				{ b: 1, a: { x: [1, 2, 3] }, gone: true, same: 'x' },
				{ a: { x: [1, 5] }, b: 2, added: null, same: 'x' },
			),
		).toEqual([
			{ path: ['a', 'x', 1], op: 'replace', before: 2, after: 5 },
			{ path: ['a', 'x', 2], op: 'remove', before: 3 },
			{ path: ['added'], op: 'add', after: null },
			{ path: ['b'], op: 'replace', before: 1, after: 2 },
			{ path: ['gone'], op: 'remove', before: true },
		]);
	});

	it('treats undefined like a missing property', () => {
		expect(diffState({ a: undefined }, {})).toEqual([]);
		expect(diffState({ a: undefined }, { a: 1 })).toEqual([
			{ path: ['a'], op: 'add', after: 1 },
		]);
	});

	it('replaces on type changes and supports ignore rules', () => {
		expect(diffState({ a: [1] }, { a: { 0: 1 } })).toEqual([
			{ path: ['a'], op: 'replace', before: [1], after: { 0: 1 } },
		]);
		expect(
			diffState(
				{ log: [1], meta: { t: 1, keep: 1 }, x: 1 },
				{ log: [2], meta: { t: 2, keep: 2 }, x: 2 },
				{ ignore: ['log', /^meta\.t$/] },
			).map((d) => d.path.join('.')),
		).toEqual(['meta.keep', 'x']);
	});
});

describe('createTimeline', () => {
	it('scrubs a tic-tac-toe match', () => {
		const sim = simulate(ticTacToe);
		sim.move('p1', 'place', 4);
		sim.move('p2', 'place', 0);
		sim.move('p1', 'place', 8);
		const timeline = createTimeline(ticTacToe, sim.match);
		expect(timeline.length).toBe(3);
		expect(timeline.state(0).cells.every((c) => c === null)).toBe(true);
		expect(timeline.state(2).cells[0]).toBe('p2');
		expect(timeline.at(3)).toEqual(sim.match);
		expect(timeline.at(99)).toEqual(sim.match);
		expect(timeline.diff(1, 2)).toEqual([
			{ path: ['cells', 0], op: 'replace', before: null, after: 'p2' },
		]);
		expect(timeline.broken).toEqual([]);
	});

	it('matches a full replay at every step of a long match', () => {
		const match = playWalk(230);
		const timeline = createTimeline(walk(), match, { checkpointEvery: 25 });
		for (const step of [0, 1, 24, 25, 26, 117, 200, 229, 230])
			expect(timeline.at(step)).toEqual(replayMatch(walk(), match, step));
	});

	it('returns independent copies', () => {
		const match = playWalk(10);
		const timeline = createTimeline(walk(), match);
		timeline.at(5).state.rolls.push(999);
		expect(timeline.state(5).rolls).not.toContain(999);
	});

	it('marks steps that no longer replay instead of throwing', () => {
		const match = playWalk(10);
		const stricter = walk('1', 3);
		const timeline = createTimeline(stricter, match);
		// Step 4 is invalid now; skipping it also shifts turn order for later steps.
		expect(timeline.broken[0]).toEqual({ step: 4, error: 'Too far' });
		expect(timeline.broken.map((b) => b.step)).toContain(10);
		expect(timeline.state(4)).toEqual(timeline.state(3));
		expect(() => timeline.at(10)).not.toThrow();
	});
});

describe('forkMatch', () => {
	it('truncates history and continues as a new version', () => {
		const match = playWalk(20);
		const fork = forkMatch(walk(), match, 7, { now: 42 });
		expect(fork.history).toEqual(match.history.slice(0, 7));
		expect(fork.state).toEqual(replayMatch(walk(), match, 7).state);
		expect(fork.version).toBe(match.version + 1);
		expect(fork.updatedAt).toBe(42);
		expect(match.history).toHaveLength(20);
		const next = applyMove(walk(), fork, fork.turn.currentPlayerId, 'roll', []);
		expect(next.ok).toBe(true);
	});

	it('forks what the timeline shows, dropping moves that no longer apply', () => {
		const match = playWalk(10);
		const stricter = walk('1', 3);
		const timeline = createTimeline(stricter, match);
		const fork = forkMatch(stricter, match, 6);
		expect(fork.state).toEqual(timeline.state(6));
		expect(fork.history).toHaveLength(
			6 - timeline.broken.filter((b) => b.step <= 6).length,
		);
		expect(replayMatch(stricter, fork).state).toEqual(fork.state);
	});
});

describe('snapshots', () => {
	it('round-trips via replay', () => {
		const game = walk();
		const match = playWalk(40);
		const json = JSON.parse(
			JSON.stringify(
				exportSnapshot(game, match, { label: 'mid', createdAt: 1 }),
			),
		);
		expect(json).toMatchObject({
			format: 'bame.snapshot',
			version: 1,
			game: 'walk',
			players: ['a', 'b', 'c'],
			meta: { label: 'mid', createdAt: 1 },
		});
		const imported = importSnapshot(game, json, { now: 5 });
		expect(imported.via).toBe('replay');
		expect(imported.match.state).toEqual(match.state);
		expect(imported.match.history).toEqual(match.history);
		expect(imported.match.rngState).toBe(match.rngState);
		expect(imported.match.createdAt).toBe(match.createdAt);
	});

	it('falls back to raw state after a rules version change', () => {
		const match = playWalk(12);
		const snapshot = exportSnapshot(walk(), match);
		const next = walk('2');
		const imported = importSnapshot(next, snapshot);
		expect(imported.via).toBe('state');
		expect(imported.error).toMatch(/Rules version/);
		expect(imported.match.state).toEqual(match.state);
		expect(imported.match.rulesVersion).toBe('2');
		const a = applyMove(
			next,
			imported.match,
			imported.match.turn.currentPlayerId,
			'roll',
			[],
		);
		const b = applyMove(walk(), match, match.turn.currentPlayerId, 'roll', []);
		expect(a.ok && b.ok && a.match.state).toEqual(b.ok && b.match.state);
	});

	it('falls back to raw state when a move no longer applies', () => {
		const match = playWalk(12);
		const imported = importSnapshot(
			walk('1', 2),
			exportSnapshot(walk(), match),
		);
		expect(imported.via).toBe('state');
		expect(imported.error).toMatch(/Too far/);
	});

	it('falls back when the replay diverges from the recorded state', () => {
		const match = playWalk(6);
		const snapshot = exportSnapshot(walk(), match);
		snapshot.state.position = -1;
		const imported = importSnapshot(walk(), snapshot);
		expect(imported).toMatchObject({ via: 'state', error: /diverged/ });
		expect(imported.match.state.position).toBe(-1);
	});

	it('keeps the recorded result when the rules now give another one', () => {
		const tie = (result: GameResult) =>
			defineGame({
				name: 'tie',
				players: 3,
				setup: () => ({}),
				moves: { end: () => {} },
				endIf: () => result,
			});
		const sim = simulate(tie({ draw: true }), { players: ['a', 'b', 'c'] });
		sim.move('a', 'end');
		const imported = importSnapshot(
			tie({ winners: ['a', 'b'] }),
			exportSnapshot(tie({ draw: true }), sim.match),
		);
		expect(imported.match.result).toEqual({ draw: true });
	});

	it('rejects foreign snapshots', () => {
		const snapshot = exportSnapshot(walk(), playWalk(1));
		expect(() => importSnapshot(ticTacToe, snapshot as never)).toThrow(
			/belongs to game/,
		);
		expect(() =>
			importSnapshot(walk(), { ...snapshot, format: 'x' } as never),
		).toThrow(/Unsupported/);
	});
});

describe('scenarios', () => {
	it('runs scripts move by move', () => {
		const scenario = defineScenario(ticTacToe, {
			id: 'corner',
			label: 'Corner opening',
			players: ['x', 'o'],
			script: [
				['x', 'place', 0],
				['o', 'place', 4],
				['x', 'place', 8],
			],
		});
		const match: Match<Board> = runScenario(scenario);
		expect(match.state.cells).toEqual([
			'x',
			null,
			null,
			null,
			'o',
			null,
			null,
			null,
			'x',
		]);
		expect(match.history.map((h) => h.playerId)).toEqual(['x', 'o', 'x']);
	});

	it('is deterministic per seed', () => {
		const scenario = defineScenario(walk(), {
			id: 'rolls',
			label: { key: 'scenario.rolls' },
			players: ['a', 'b'],
			script: [
				['a', 'roll'],
				['b', 'roll'],
				['a', 'roll'],
			],
		});
		const a = runScenario(scenario, { seed: 'bug-142', now: 1, id: 'm' });
		const b = runScenario(scenario, { seed: 'bug-142', now: 1, id: 'm' });
		expect(a).toEqual(b);
		expect(runScenario(scenario, { seed: 'other' }).state.rolls).not.toEqual(
			createMatch(walk(), { players: ['a', 'b'] }).state.rolls,
		);
	});

	it('rejects unknown players', () => {
		const scenario = defineScenario(ticTacToe, {
			id: 'typo',
			label: 'Typo',
			players: ['x', 'o'],
			script: [['place', 'x', 0] as never],
		});
		expect(() => runScenario(scenario)).toThrow(/step 0: Unknown player/);
	});

	it('reports the failing step index', () => {
		const scenario = defineScenario(ticTacToe, {
			id: 'bad',
			label: 'Bad',
			players: ['x', 'o'],
			script: [
				['x', 'place', 0],
				['o', 'place', 0],
			],
		});
		expect(() => runScenario(scenario)).toThrow(ScenarioError);
		try {
			runScenario(scenario);
		} catch (error) {
			expect(error).toMatchObject({ step: 1, scenario: 'bad' });
			expect((error as Error).message).toMatch(/step 1: Occupied/);
		}
	});
});
