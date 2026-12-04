import { describe, expect, it } from 'vitest';
import { simulate } from '../testing/index.js';
import { defineGame } from './define-game.js';
import { awaitingPlayers, isAwaitingPlayer } from './turn.js';
import type { MoveContext } from './types.js';

const turn = {
	number: 1,
	currentPlayerId: 'a',
	currentPlayerIndex: 0,
	movesMade: 0,
};

describe('awaitingPlayers', () => {
	it('prefers waitingFor interrupts over the current player', () => {
		expect(awaitingPlayers(turn)).toEqual(['a']);
		expect(awaitingPlayers({ ...turn, waitingFor: ['b', 'c'] })).toEqual([
			'b',
			'c',
		]);
		expect(awaitingPlayers({ ...turn, waitingFor: [] })).toEqual(['a']);
	});
});

describe('isAwaitingPlayer', () => {
	it('follows waitingFor, current player, status and eliminations', () => {
		expect(isAwaitingPlayer({ status: 'active', turn }, 'a')).toBe(true);
		expect(isAwaitingPlayer({ status: 'active', turn }, 'b')).toBe(false);
		expect(isAwaitingPlayer({ status: 'finished', turn }, 'a')).toBe(false);
		const waiting = { ...turn, waitingFor: ['b'] };
		expect(isAwaitingPlayer({ status: 'active', turn: waiting }, 'b')).toBe(
			true,
		);
		expect(isAwaitingPlayer({ status: 'active', turn: waiting }, 'a')).toBe(
			false,
		);
		expect(
			isAwaitingPlayer(
				{ status: 'active', turn: { ...turn, eliminated: ['a'] } },
				'a',
			),
		).toBe(false);
	});
});

describe('turn.freeMoves', () => {
	const game = defineGame({
		name: 'free-moves',
		players: 2,
		setup: () => ({ moves: 0, edits: 0 }),
		moves: {
			act: (ctx: MoveContext<{ moves: number; edits: number }>) => {
				ctx.state.moves++;
			},
			edit: (ctx: MoveContext<{ moves: number; edits: number }>) => {
				ctx.state.edits++;
			},
			handOff: (
				ctx: MoveContext<{ moves: number; edits: number }>,
				next: string,
			) => ctx.endTurn(next),
			keep: (ctx: MoveContext<{ moves: number; edits: number }>) =>
				ctx.keepTurn(),
		},
		turn: { movesPerTurn: 3, freeMoves: ['edit', 'handOff'] },
	});

	it('never consumes a turn move or ends the turn', () => {
		const sim = simulate(game);
		sim.move('p1', 'act');
		for (let i = 0; i < 5; i++) expect(sim.move('p1', 'edit').ok).toBe(true);
		expect(sim.turn).toMatchObject({ currentPlayerId: 'p1', movesMade: 1 });
		sim.move('p1', 'act');
		sim.move('p1', 'act');
		expect(sim.turn).toMatchObject({ currentPlayerId: 'p2', movesMade: 0 });
	});

	it('is allowed out of turn without affecting the turn owner', () => {
		const sim = simulate(game);
		sim.move('p1', 'act');
		expect(sim.move('p2', 'act')).toMatchObject({ code: 'NOT_YOUR_TURN' });
		expect(sim.move('p2', 'edit').ok).toBe(true);
		expect(sim.turn).toMatchObject({ currentPlayerId: 'p1', movesMade: 1 });
		expect(sim.canMove('p2', 'edit')).toBe(true);
		expect(sim.canMove('p2', 'act')).toBe(false);
	});

	it('honors an explicit endTurn directive', () => {
		const sim = simulate(game);
		sim.move('p1', 'act');
		expect(sim.move('p2', 'handOff', 'p2').ok).toBe(true);
		expect(sim.turn).toMatchObject({
			number: 2,
			currentPlayerId: 'p2',
			movesMade: 0,
		});
	});

	it('still counts keepTurn moves that are not free', () => {
		const sim = simulate(game);
		sim.move('p1', 'keep');
		expect(sim.turn.movesMade).toBe(1);
	});
});
