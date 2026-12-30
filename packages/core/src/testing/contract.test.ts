import { describe, expect, it } from 'vitest';
import { rockPaperScissors } from '../../../../examples/rock-paper-scissors/src/game';
import { ticTacToe } from '../../../../examples/tic-tac-toe/src/game';
import {
	defineGame,
	type Game,
	invalid,
	type MoveMap,
} from '../engine/index.js';
import { defineGameContract, type GameContractSpec } from './contract.js';

defineGameContract({
	game: ticTacToe,
	sampleMove: (sim, rng) => {
		const open = sim.state.board
			.map((cell, idx) => (cell === null ? idx : -1))
			.filter((idx) => idx >= 0);
		if (open.length === 0) return null;
		return {
			playerId: sim.turn.currentPlayerId,
			move: 'place',
			args: [rng.pick(open)],
		};
	},
});

defineGameContract({
	game: rockPaperScissors,
	sampleMove: (sim, rng) => {
		const pending = sim.match.players.find(
			(p) => !sim.state.currentChoices[p.id],
		);
		if (!pending) return null;
		return {
			playerId: pending.id,
			move: 'choose',
			args: [rng.pick(['rock', 'paper', 'scissors'])],
		};
	},
});

defineGameContract({
	game: defineGame({
		name: 'race-only',
		players: { min: 2, max: 8 },
		turn: { raceMoves: ['grab'] },
		setup: () => ({ grabs: 0 }),
		moves: {
			grab: ({ state }) => {
				state.grabs += 1;
			},
		},
	}),
	sampleMove: (sim, rng) => ({
		playerId: rng.pick(sim.match.players).id,
		move: 'grab',
		args: [],
	}),
});

describe('defineGameContract failure detection', () => {
	async function collectContractFailures<
		TState,
		TMoves extends MoveMap<TState>,
		TConfig = unknown,
		TView = TState,
	>(
		game: Game<TState, TMoves, TConfig, TView>,
		sampleMove?: GameContractSpec<TState, TMoves, TConfig, TView>['sampleMove'],
	): Promise<string[]> {
		const cases: Array<{ name: string; fn: () => void | Promise<void> }> = [];
		defineGameContract({
			game,
			runtimeSmoke: false,
			sampleMove,
			describe: (_name, register) => register(),
			it: (name, fn) => {
				cases.push({ name, fn });
			},
		});
		const failures: string[] = [];
		for (const c of cases) {
			try {
				await c.fn();
			} catch (err) {
				failures.push(
					`${c.name}: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		}
		return failures;
	}

	it('catches non-deterministic setup', async () => {
		let counter = 0;
		const badDeterminism = defineGame({
			name: 'bad-determinism',
			players: 2,
			setup: () => ({ nonce: ++counter }),
			moves: { pass: () => {} },
		});
		const failures = await collectContractFailures(badDeterminism);
		expect(failures.some((f) => f.includes('deterministic setup state'))).toBe(
			true,
		);
	});

	it('catches non-JSON state (Map/Set/NaN)', async () => {
		const badJson = defineGame({
			name: 'bad-json',
			players: 2,
			setup: () => ({ bag: new Set([1, 2]) }),
			moves: {
				noop: () => invalid('nope'),
			},
		});
		const failures = await collectContractFailures(badJson);
		expect(failures.some((f) => f.includes('JSON'))).toBe(true);
	});

	it('catches a view that breaks for spectators once play is under way', async () => {
		const game = defineGame({
			name: 'seat-only-view',
			players: 2,
			setup: () => ({ passed: {} as Record<string, string> }),
			moves: {
				pass: ({ state, player }) => {
					state.passed[player.id] = 'yes';
				},
			},
			view: ({ state, playerId }) =>
				Object.keys(state.passed).length > 0
					? state.passed[playerId as string].length
					: 0,
		});
		const failures = await collectContractFailures(game, (sim) => {
			const { currentPlayerId } = sim.turn;
			return sim.state.passed[currentPlayerId]
				? null
				: { playerId: currentPlayerId, move: 'pass', args: [] };
		});
		expect(failures).toEqual([expect.stringContaining('fuzz walks')]);
	});

	it('catches inert sampleMove callbacks that return null without advancing active matches', async () => {
		const activeGame = defineGame({
			name: 'inert-sampler',
			players: 2,
			setup: () => ({ step: 0 }),
			moves: { pass: () => {} },
		});
		const failures = await collectContractFailures(activeGame, () => null);
		expect(failures.some((f) => f.includes('executed'))).toBe(false);
		expect(failures.some((f) => f.includes('without executing any move'))).toBe(
			true,
		);
	});
});
