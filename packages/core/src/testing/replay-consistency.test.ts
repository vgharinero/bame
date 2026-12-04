import { describe, expect, it } from 'vitest';
import { defineGame, type MoveContext } from '../engine/index.js';
import { checkReplayConsistency, simulate } from './index.js';

const makeGame = (leak: boolean) =>
	defineGame({
		name: 'attack',
		players: 2,
		setup: () => ({ armies: { p1: 10, p2: 10 } as Record<string, number> }),
		moves: {
			attack: (ctx: MoveContext<{ armies: Record<string, number> }>) => {
				const target = ctx.player.id === 'p1' ? 'p2' : 'p1';
				const roll = leak
					? Math.floor(Math.random() * 1e9)
					: ctx.random.int(1, 6);
				ctx.state.armies[target] -= roll;
			},
		},
	});

describe('checkReplayConsistency', () => {
	it('passes for seeded randomness', () => {
		const game = makeGame(false);
		const sim = simulate(game);
		for (let i = 0; i < 6; i++) sim.move(sim.turn.currentPlayerId, 'attack');
		expect(checkReplayConsistency(game, sim.match)).toEqual({ ok: true });
	});

	it('reports the first divergent step for Math.random()', () => {
		const game = makeGame(true);
		const sim = simulate(game);
		for (let i = 0; i < 4; i++) sim.move(sim.turn.currentPlayerId, 'attack');
		const report = checkReplayConsistency(game, sim.match);
		expect(report.ok).toBe(false);
		if (!report.ok) {
			expect(report.step).toBe(1);
			expect(report.diff[0].path).toEqual(['state', 'armies', 'p2']);
		}
	});

	it('reports moves that no longer replay', () => {
		const game = makeGame(false);
		const sim = simulate(game);
		sim.move('p1', 'attack');
		const tampered = {
			...sim.match,
			history: [{ ...sim.match.history[0], playerId: 'p2' }],
		};
		expect(checkReplayConsistency(game, tampered)).toMatchObject({
			ok: false,
			step: 1,
			error: 'Not your turn',
		});
	});
});
