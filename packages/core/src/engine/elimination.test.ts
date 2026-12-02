import { describe, expect, it } from 'vitest';
import { defineGame } from './define-game.js';
import {
	applyMove,
	buildPlacementRankings,
	canMove,
	createMatch,
	forfeitMatch,
} from './runner.js';

interface RiskLikeState {
	armies: Record<string, number>;
}

const riskLikeGame = defineGame({
	name: 'elimination-test',
	players: { min: 3, max: 4 },
	setup: ({ players }): RiskLikeState => ({
		armies: Object.fromEntries(players.map((p) => [p.id, 3])),
	}),
	turn: {
		allowOutOfTurn: ['fortify'],
	},
	moves: {
		attack: ({ state, eliminate }, victim: string) => {
			state.armies[victim] = 0;
			eliminate(victim);
		},
		bankruptSelf: ({ state, player, eliminate, keepTurn }) => {
			state.armies[player.id] = 0;
			eliminate(player.id);
			return keepTurn();
		},
		promptAll: ({ waitFor }) => {
			waitFor('opponents');
		},
		fortify: () => {},
		pass: () => {},
	},
	endIf: ({ state, turn }) => {
		const alive = Object.keys(state.armies).filter(
			(id) => state.armies[id] > 0,
		);
		if (alive.length === 1) {
			return {
				winner: alive[0],
				rankings: buildPlacementRankings(
					Object.keys(state.armies),
					turn.eliminated ?? [],
					[alive[0]],
				),
			};
		}
		return undefined;
	},
});

describe('player elimination and placement rankings', () => {
	it('skips eliminated players in turn rotation, blocks their moves, keeps view access, and builds rankings', () => {
		let match = createMatch(riskLikeGame, {
			id: 'm1',
			players: ['alice', 'bob', 'carol'],
		});

		// Alice eliminates Bob; turn should skip Bob and go straight to Carol
		const res1 = applyMove(riskLikeGame, match, 'alice', 'attack', ['bob']);
		expect(res1.ok).toBe(true);
		if (!res1.ok) return;
		match = res1.match;

		expect(match.turn.eliminated).toEqual(['bob']);
		expect(match.turn.currentPlayerId).toBe('carol');
		expect(canMove(riskLikeGame, match, 'bob', 'fortify')).toBe(false);

		const bobAttempt = applyMove(riskLikeGame, match, 'bob', 'fortify', []);
		expect(bobAttempt).toMatchObject({
			ok: false,
			code: 'PLAYER_ELIMINATED',
		});

		// waitFor('opponents') excludes already-eliminated Bob
		const promptRes = applyMove(riskLikeGame, match, 'carol', 'promptAll', []);
		expect(promptRes.ok).toBe(true);
		if (!promptRes.ok) return;
		expect(promptRes.match.turn.waitingFor).toEqual(['alice']);

		// Eliminated player still retains view access; Carol eliminates Alice -> Carol wins
		const res2 = applyMove(riskLikeGame, match, 'carol', 'attack', ['alice']);
		expect(res2.ok).toBe(true);
		if (!res2.ok) return;
		expect(res2.match.status).toBe('finished');
		expect(res2.match.result).toEqual({
			winner: 'carol',
			rankings: ['carol', 'alice', 'bob'],
		});
	});

	it('advances past an active player who eliminates themselves even after keepTurn()', () => {
		const match = createMatch(riskLikeGame, {
			id: 'm2',
			players: ['alice', 'bob', 'carol'],
		});
		const res = applyMove(riskLikeGame, match, 'alice', 'bankruptSelf', []);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.match.turn.eliminated).toEqual(['alice']);
		expect(res.match.turn.currentPlayerId).toBe('bob');
	});

	it('rolls back cleanly if eliminate targets an unknown player', () => {
		const match = createMatch(riskLikeGame, {
			id: 'm3',
			players: ['alice', 'bob', 'carol'],
		});
		const res = applyMove(riskLikeGame, match, 'alice', 'attack', ['ghost']);
		expect(res).toMatchObject({ ok: false, code: 'UNKNOWN_PLAYER' });
	});

	it('rejects explicit endTurn to an eliminated player and filters eliminated responders from explicit waitFor', () => {
		const explicitGame = defineGame({
			name: 'explicit-eligibility',
			players: { min: 3, max: 3 },
			setup: () => ({ ok: true }),
			moves: {
				eliminateAndJump: (
					{ eliminate, endTurn },
					deadId: string,
					jumpId: string,
				) => {
					eliminate(deadId);
					return endTurn(jumpId);
				},
				eliminateAndWait: (
					{ eliminate, waitFor },
					deadId: string,
					targets: string[],
				) => {
					eliminate(deadId);
					waitFor(targets);
				},
			},
		});

		const m = createMatch(explicitGame, { id: 'm4', players: ['a', 'b', 'c'] });
		const badJump = applyMove(explicitGame, m, 'a', 'eliminateAndJump', [
			'b',
			'b',
		]);
		expect(badJump).toMatchObject({ ok: false, code: 'PLAYER_ELIMINATED' });

		const mixedWait = applyMove(explicitGame, m, 'a', 'eliminateAndWait', [
			'b',
			['b', 'c'],
		]);
		expect(mixedWait.ok).toBe(true);
		if (!mixedWait.ok) return;
		expect(mixedWait.match.turn.waitingFor).toEqual(['c']);

		const onlyElimWait = applyMove(explicitGame, m, 'a', 'eliminateAndWait', [
			'b',
			['b'],
		]);
		expect(onlyElimWait.ok).toBe(true);
		if (!onlyElimWait.ok) return;
		expect(onlyElimWait.match.turn.waitingFor).toBeUndefined();
	});

	it('finishes with a draw and full rankings if all players are eliminated without a game endIf winner', () => {
		const wipeGame = defineGame({
			name: 'wipeout',
			players: { min: 2, max: 2 },
			setup: () => ({}),
			moves: {
				wipeAll: ({ players, eliminate }) => {
					for (const p of players) eliminate(p.id);
				},
			},
		});

		const m = createMatch(wipeGame, { id: 'm5', players: ['a', 'b'] });
		const res = applyMove(wipeGame, m, 'a', 'wipeAll', []);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.match.status).toBe('finished');
		expect(res.match.result).toEqual({
			winner: null,
			draw: true,
			reason: 'All players eliminated',
			rankings: ['b', 'a'],
		});
	});

	it('rejects eliminated players on forfeit, scores remaining eligible opponents, and filters unknown IDs from rankings', () => {
		let m = createMatch(riskLikeGame, {
			id: 'm6',
			players: ['alice', 'bob', 'carol'],
		});
		const hit = applyMove(riskLikeGame, m, 'alice', 'attack', ['bob']);
		if (!hit.ok) throw new Error('expected hit');
		m = hit.match;

		const deadForfeit = forfeitMatch(riskLikeGame, m, 'bob');
		expect(deadForfeit).toMatchObject({ ok: false, code: 'PLAYER_ELIMINATED' });

		const aliceForfeit = forfeitMatch(riskLikeGame, m, 'alice');
		expect(aliceForfeit.ok).toBe(true);
		if (!aliceForfeit.ok) return;
		expect(aliceForfeit.match.result).toEqual({
			winner: 'carol',
			reason: 'alice forfeited',
			rankings: ['carol', 'alice', 'bob'],
		});

		expect(
			buildPlacementRankings(
				['alice', 'bob'],
				['ghost', 'bob'],
				['fake-winner'],
			),
		).toEqual(['alice', 'bob']);
	});
});
