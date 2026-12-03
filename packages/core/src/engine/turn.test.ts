import { describe, expect, it } from 'vitest';
import { awaitingPlayers, isAwaitingPlayer } from './turn.js';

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
