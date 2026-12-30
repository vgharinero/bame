import { describe, expect, it } from 'vitest';
import { exportSnapshot, forkMatch, importSnapshot } from '../replay/index.js';
import { checkReplayConsistency } from '../testing/index.js';
import {
	applyMove,
	applyTimeout,
	bankLeft,
	createMatch,
	defineGame,
	isOverdue,
	type Match,
	type MoveContext,
	restoreMatch,
	type TurnTimeout,
	undoMove,
	viewFor,
} from './index.js';

interface Trade {
	answered: string[];
}
type Clock = TurnTimeout<Trade, 'done'>;

const done = (ctx: MoveContext<Trade>) => ctx.endTurn();

/** Turns in which the owner may make offers, or ask the whole table. */
const trading = (turnTimeout: Clock) =>
	defineGame({
		name: 'trading',
		players: { min: 2, max: 4 },
		setup: (): Trade => ({ answered: [] }),
		turn: { allowUndo: true },
		moves: {
			done,
			tinker: ({ keepTurn }) => keepTurn(),
			offer: ({ waitFor }) => waitFor('opponents'),
			askAll: ({ waitFor }) => waitFor('all'),
			withdraw: ({ waitFor, keepTurn }) => {
				waitFor(null);
				return keepTurn();
			},
			answer: ({ turn, player, waitFor }) =>
				waitFor(
					(turn.waitingFor ?? []).filter((id: string) => id !== player.id),
				),
		},
		onForfeit: () => {},
		turnTimeout,
	});
type TradingGame = ReturnType<typeof trading>;
type TradingMatch = Match<Trade, unknown>;

const ok = (outcome: ReturnType<typeof applyTimeout>): TradingMatch => {
	if (!outcome?.ok) throw new Error(outcome?.error ?? 'no outcome');
	return outcome.match as TradingMatch;
};

/** A match driven by explicit times; overdue players are acted for first, as services do. */
const play = (game: TradingGame, players = ['a', 'b', 'c']) => {
	const table = {
		match: createMatch(game, { players, config: undefined, now: 0 }),
		settle(now: number) {
			let steps = 0;
			while (isOverdue(table.match, now)) {
				table.match = ok(applyTimeout(game, table.match, now));
				if (++steps > 20) throw new Error('settling does not end');
			}
			return steps;
		},
		move(playerId: string, move: keyof TradingGame['moves'], now: number) {
			table.settle(now);
			table.match = ok(applyMove(game, table.match, playerId, move, [], now));
			return table.match;
		},
		undo(playerId: string, now: number) {
			table.settle(now);
			table.match = ok(undoMove(game, table.match, playerId, now));
			return table.match;
		},
	};
	return table;
};

const auto = () => ({ move: 'done' }) as const;

describe('turnTimeout.bank', () => {
	it('runs only on the awaited player and ends their match when it is empty', () => {
		const clocks: string[] = [];
		const game = trading({
			bank: { ms: 1000, incrementMs: 50 },
			action: ({ clock, player }) => {
				clocks.push(`${player.id}:${clock}`);
				return 'forfeit';
			},
		});
		const t = play(game, ['a', 'b']);
		expect(t.match.deadline).toBe(1000);
		t.move('a', 'done', 600);
		expect(t.match).toMatchObject({
			banks: { a: 450, b: 1000 },
			deadline: 1600,
		});
		t.move('b', 'done', 700);
		const view = viewFor(game, t.match, null);
		expect(view).not.toHaveProperty('clock');
		expect(['a', 'b'].map((id) => bankLeft(view, id, 900))).toEqual([250, 950]);

		expect(t.settle(1149)).toBe(0);
		t.settle(5000);
		expect(clocks).toEqual(['a:bank']);
		expect(t.match).toMatchObject({
			status: 'finished',
			result: { winner: 'b' },
			banks: { a: 0, b: 950 },
		});
		expect(t.match.deadline).toBeUndefined();
		expect(checkReplayConsistency(game, t.match)).toEqual({ ok: true });
	});

	it('grants the increment once per turn, however many moves or undos it takes', () => {
		const t = play(
			trading({ bank: { ms: 1000, incrementMs: 500 }, action: auto }),
		);
		for (let now = 10; now <= 50; now += 10) {
			t.move('a', 'tinker', now);
			t.move('a', 'offer', now);
			t.move('a', 'withdraw', now);
		}
		expect(t.match.banks).toEqual({ a: 950, b: 1000, c: 1000 });
		t.move('a', 'offer', 50);
		t.move('b', 'answer', 60);
		t.move('c', 'answer', 70);
		t.move('a', 'done', 100);
		const ended = { a: 1420, b: 1490, c: 1480 };
		expect(t.match.banks).toEqual(ended);
		for (let now = 100; now < 200; now += 10) {
			t.undo('a', now);
			t.move('a', 'done', now);
		}
		// Only b paid for the time b was on the move.
		expect(t.match.banks).toEqual({ ...ended, b: 1400 });
	});

	it('acts only for the player whose bank ran out during a question', () => {
		const t = play(
			trading({
				bank: { ms: 1000 },
				action: () => 'forfeit',
			}),
		);
		t.move('a', 'done', 0);
		t.move('b', 'done', 700);
		t.move('c', 'offer', 700);
		expect(t.match).toMatchObject({
			banks: { a: 1000, b: 300, c: 1000 },
			deadline: 1000,
		});
		// The server is late, which must not cost a anything.
		expect(t.settle(1500)).toBe(1);
		expect(t.match.turn).toMatchObject({
			waitingFor: ['a'],
			eliminated: ['b'],
		});
		expect(t.match).toMatchObject({
			banks: { a: 700, b: 0, c: 1000 },
			deadline: 2200,
		});
		t.move('a', 'answer', 1600);
		expect(t.match.banks).toEqual({ a: 600, b: 0, c: 1000 });
	});

	it('lets players go on with little time when nobody has any left', () => {
		const t = play(trading({ bank: { ms: 1000 }, action: auto }));
		for (let i = 0; i < 6; i++)
			expect(t.settle(t.match.deadline as number)).toBe(1);
		expect(t.match.banks).toEqual({ a: 10_000, b: 10_000, c: 10_000 });
		expect(t.settle(10_000_000)).toBe(1);
	});

	it('combines with a turn limit: whichever comes first', () => {
		const clocks: string[] = [];
		const t = play(
			trading({
				ms: 400,
				bank: { ms: 1000 },
				action: ({ clock, player }) => {
					clocks.push(`${player.id}:${clock}`);
					return { move: 'done' };
				},
			}),
			['a', 'b'],
		);
		for (let i = 0; i < 5; i++) t.settle(t.match.deadline as number);
		expect(clocks).toEqual(['a:turn', 'b:turn', 'a:turn', 'b:turn', 'a:bank']);
	});
});

describe('the turn limit around a question', () => {
	const game = trading({ ms: 1000, action: auto });

	it('goes on with the time it had left once the others have answered', () => {
		const t = play(game);
		t.move('a', 'offer', 300);
		expect(t.match.deadline).toBe(1300);
		t.move('b', 'answer', 400);
		expect(t.match.deadline).toBe(1300);
		t.move('c', 'answer', 1200);
		expect(t.match.deadline).toBe(1900);
		expect(checkReplayConsistency(game, t.match)).toEqual({ ok: true });
	});

	it.each([
		['withdrawing offers', ['offer', 'withdraw']],
		['replacing offers', ['offer', 'offer']],
		['proposing and undoing', ['offer', 'undo']],
		['ending the turn and undoing', ['done', 'undo']],
		['withdrawing and undoing', ['offer', 'withdraw', 'undo', 'withdraw']],
		['undoing twice', ['offer', 'withdraw', 'undo', 'undo']],
	] as const)('cannot be stretched for ever by %s', (_, moves) => {
		const t = play(game);
		let now = 0;
		// A script that spends no time on its own clock and waits as long as it can.
		while (
			t.match.turn.number === 1 ||
			t.match.history.at(-1)?.move === 'done'
		) {
			if (t.match.history.at(-1)?.timedOut) break;
			for (const move of moves) {
				if (move === 'undo') t.undo('a', now);
				else t.move('a', move, now);
				now += 450;
				if (t.settle(now)) break;
			}
			if (now > 100_000) throw new Error('the turn never ends');
		}
		expect(now).toBeLessThan(15_000);
	});

	it('costs the owner at most half of what was left to take a question back', () => {
		const t = play(game);
		t.move('a', 'offer', 200);
		expect(t.move('a', 'withdraw', 300).deadline).toBe(1000);
		t.move('a', 'offer', 400);
		expect(t.move('a', 'withdraw', 1300).deadline).toBe(1600);
	});
});

describe('clocks outside normal play', () => {
	const game = trading({ ms: 1000, bank: { ms: 5000 }, action: auto });

	it('restarts the turn but keeps the banks in forks, snapshots and restores', () => {
		const t = play(game);
		t.move('a', 'done', 700);
		t.move('b', 'done', 900);
		const { match } = t;
		const now = 1_000_000;
		const snapshot = exportSnapshot(game, match);
		const copies = [
			forkMatch(game, match, 2, { now }),
			importSnapshot(game, snapshot, { now }).match,
			importSnapshot({ ...game, rulesVersion: '2' }, snapshot, { now }).match,
			restoreMatch(game, { ...match, now }),
		];
		for (const copy of copies)
			expect(copy).toMatchObject({
				banks: { a: 4300, b: 4800, c: 5000 },
				deadline: now + 1000,
				updatedAt: now,
			});
	});

	it('plays on matches stored before they had these clocks', () => {
		const { clock: _, banks: __, ...stored } = play(game).match;
		const asked = ok(applyMove(game, stored, 'a', 'offer', [], 400));
		expect(asked.banks).toBeUndefined();
		const closed = ok(applyMove(game, asked, 'a', 'withdraw', [], 500));
		expect(closed.deadline).toBe(1000);
		expect(ok(undoMove(game, closed, 'a', 600)).banks).toBeUndefined();
	});

	it('needs a limit, and lets the config switch the bank off', () => {
		expect(() => trading({ action: auto })).toThrow('ms, bank or both');
		const off = trading({ bank: { ms: () => undefined }, action: auto });
		const { match } = play(off);
		expect(match).not.toHaveProperty('deadline');
		expect(match).not.toHaveProperty('banks');
	});
});
