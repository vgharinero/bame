import { describe, expect, it } from 'vitest';
import { defineGame } from './define-game.js';
import { restoreMatch } from './restore.js';
import { applyMove, createMatch } from './runner.js';
import type { Match, MoveContext, SetupContext } from './types.js';

const dice = defineGame({
	name: 'dice',
	players: { min: 2, max: 3 },
	setup: ({ random }: SetupContext): { rolls: number[] } => ({
		rolls: [random.int(1, 6)],
	}),
	moves: {
		roll: (ctx: MoveContext<{ rolls: number[] }>) => {
			ctx.state.rolls.push(ctx.random.int(1, 6));
		},
	},
});

function play(match: Match<{ rolls: number[] }>, count: number) {
	let current = match;
	for (let i = 0; i < count; i++) {
		const outcome = applyMove(
			dice,
			current,
			current.turn.currentPlayerId,
			'roll',
			[],
			1000 + i,
		);
		if (!outcome.ok) throw new Error(outcome.error);
		current = outcome.match;
	}
	return current;
}

describe('restoreMatch', () => {
	it('round-trips a match created with createMatch', () => {
		const original = play(
			createMatch(dice, { players: ['a', 'b'], seed: 's', now: 5 }),
			3,
		);
		const restored = restoreMatch(dice, {
			...original,
			now: original.updatedAt,
		});
		expect(restored).toEqual(original);
	});

	it('continues deterministically after restoring raw state', () => {
		const original = play(
			createMatch(dice, { players: ['a', 'b', 'c'], seed: 'x', now: 1 }),
			4,
		);
		const restored = restoreMatch(dice, {
			players: ['a', 'b', 'c'],
			config: undefined,
			seed: original.seed,
			rngState: original.rngState,
			state: original.state,
			turn: original.turn,
		});
		expect(restored.history).toEqual([]);
		expect(restored.status).toBe('active');
		expect(play(restored, 5).state).toEqual(play(original, 5).state);
	});

	it('rejects inconsistent input', () => {
		const match = createMatch(dice, { players: ['a', 'b'] });
		expect(() => restoreMatch(dice, { ...match, players: ['a', 'a'] })).toThrow(
			/Duplicate/,
		);
		expect(() => restoreMatch(dice, { ...match, players: ['a'] })).toThrow(
			/requires between/,
		);
		expect(() =>
			restoreMatch(dice, {
				...match,
				turn: { ...match.turn, currentPlayerId: 'b' },
			}),
		).toThrow(/turn/);
		expect(() =>
			restoreMatch(dice, { ...match, state: { rolls: [Number.NaN] } }),
		).toThrow(/JSON/);
	});
});
