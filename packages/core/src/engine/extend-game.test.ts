import { describe, expect, it } from 'vitest';
import { simulate } from '../testing/index.js';
import { defineGame } from './define-game.js';
import { extendGame, mergeTurnOptions } from './extend-game.js';
import { invalid } from './invalid.js';
import { validateMove } from './runner.js';
import type { MatchView, MoveContext } from './types.js';

interface Board {
	cells: (string | null)[];
}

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
	endIf: ({ state }) => {
		for (const [a, b, c] of lines) {
			const v = state.cells[a];
			if (v && v === state.cells[b] && v === state.cells[c])
				return { winner: v };
		}
		return state.cells.every(Boolean) ? { draw: true } : undefined;
	},
});

type Ext = Board & { notes: string[]; hint: boolean };

describe('extendGame', () => {
	it('adds state and moves while keeping base moves', () => {
		const game = extendGame(ticTacToe, {
			name: 'notes',
			setup: (_ctx, state): Ext => ({ ...state, notes: [], hint: false }),
			moves: {
				note: (ctx: MoveContext<Ext>, text: string) => {
					ctx.state.notes.push(text);
				},
			},
		});
		expect(game.name).toBe('tic-tac-toe-notes');
		expect(game.minPlayers).toBe(2);
		const sim = simulate(game);
		expect(sim.state).toEqual({
			cells: Array(9).fill(null),
			notes: [],
			hint: false,
		});
		expect(sim.move('p1', 'note', 'hello').ok).toBe(true);
		expect(sim.move('p2', 'place', 4).ok).toBe(true);
		expect(sim.state.notes).toEqual(['hello']);
		expect(sim.state.cells[4]).toBe('p2');
	});

	it('passes the base move to function-form overrides', () => {
		const game = extendGame(ticTacToe, {
			moves: (base) => ({
				place: (ctx: MoveContext<Board>, cell: number) => {
					if (cell === 0) return ctx.invalid('Corner is reserved');
					return base.place(ctx, cell);
				},
			}),
		});
		expect(game.name).toBe('tic-tac-toe');
		const sim = simulate(game);
		expect(sim.move('p1', 'place', 0)).toMatchObject({
			ok: false,
			error: 'Corner is reserved',
		});
		expect(sim.move('p1', 'place', 1).ok).toBe(true);
	});

	it('composes validateArgs middleware with and without a base validator', () => {
		const ext = {
			validateArgs: (
				move: string,
				args: readonly unknown[],
				next: (m: string, a: readonly unknown[]) => unknown,
			) =>
				move === 'place' && typeof args[0] !== 'number'
					? 'cell must be a number'
					: (next(move, args) as undefined),
		};
		const plain = simulate(extendGame(ticTacToe, ext));
		expect(plain.move('p1', 'place', 'x' as never)).toMatchObject({
			error: 'cell must be a number',
		});
		expect(plain.move('p1', 'place', 2).ok).toBe(true);

		const strict = defineGame({
			...ticTacToe,
			validateArgs: (_move, args) =>
				(args[0] as number) > 8 ? 'out of range' : undefined,
		});
		const sim = simulate(extendGame(strict, ext));
		expect(sim.move('p1', 'place', 9)).toMatchObject({ error: 'out of range' });
		expect(sim.move('p1', 'place', 'x' as never)).toMatchObject({
			error: 'cell must be a number',
		});
	});

	it('runs base validateArgs only for base moves', () => {
		const strict = defineGame({
			...ticTacToe,
			validateArgs: (move) => (move === 'place' ? undefined : 'unknown move'),
		});
		const game = extendGame(strict, {
			moves: { ping: () => {} },
			turn: { freeMoves: ['ping'] },
		});
		expect(simulate(game).move('p2', 'ping').ok).toBe(true);
	});

	it('composes checkMove middleware with and without a base check', () => {
		const deny8 = (
			view: MatchView,
			move: string,
			args: readonly unknown[],
			next: (
				v: MatchView,
				m: string,
				a: readonly unknown[],
			) => 'allowed' | 'denied' | 'unknown',
		) => (args[0] === 8 ? 'denied' : next(view, move, args));

		const plain = extendGame(ticTacToe, { checkMove: deny8 });
		const sim = simulate(plain);
		const view = sim.view('p1');
		expect(plain.checkMove?.(view, 'place', [8])).toBe('denied');
		expect(plain.checkMove?.(view, 'place', [1])).toBe('unknown');

		const checked = defineGame({
			...ticTacToe,
			checkMove: (v, _move, args) =>
				v.state.cells[args[0] as number] === null ? 'allowed' : 'denied',
		});
		const game = extendGame(checked, {
			checkMove: deny8,
			moves: { ping: () => {} },
		});
		const view2 = simulate(game).view('p1');
		expect(game.checkMove?.(view2, 'place', [8])).toBe('denied');
		expect(game.checkMove?.(view2, 'place', [1])).toBe('allowed');
		expect(game.checkMove?.(view2, 'ping', [])).toBe('unknown');
		expect(
			validateMove(game, view2 as MatchView<Board>, 'p1', 'place', [8]).ok,
		).toBe(false);
	});

	it('rejects moves in beforeMove and runs afterMove only after valid moves', () => {
		const calls: string[] = [];
		const game = extendGame(ticTacToe, {
			setup: (_ctx, state): Ext => ({ ...state, notes: [], hint: false }),
			beforeMove: (ctx, move, args) => {
				calls.push(`before:${move}:${args[0]}`);
				if (ctx.state.hint) return invalid({ code: 'FROZEN' });
			},
			afterMove: (ctx, move, args) => {
				calls.push(`after:${move}:${args[0]}`);
				ctx.state.notes.push(`${ctx.player.id}@${args[0]}`);
			},
			moves: {
				freeze: (ctx: MoveContext<Ext>) => {
					ctx.state.hint = true;
				},
			},
		});
		const sim = simulate(game);
		expect(sim.move('p1', 'place', 0).ok).toBe(true);
		expect(sim.move('p2', 'place', 0).ok).toBe(false);
		expect(sim.state.notes).toEqual(['p1@0']);
		expect(calls).toEqual([
			'before:place:0',
			'after:place:0',
			'before:place:0',
		]);
		expect(sim.move('p2', 'freeze').ok).toBe(true);
		expect(sim.move('p1', 'place', 1)).toMatchObject({ code: 'FROZEN' });
	});

	it('lets afterMove see state returned (not mutated) by a move', () => {
		const pure = defineGame({
			name: 'counter',
			players: 1,
			setup: () => ({ n: 0, seen: [] as number[] }),
			moves: {
				inc: (ctx: MoveContext<{ n: number; seen: number[] }>) => ({
					...ctx.state,
					n: ctx.state.n + 1,
				}),
			},
		});
		const sim = simulate(
			extendGame(pure, {
				afterMove: (ctx) => {
					ctx.state.seen.push(ctx.state.n);
				},
			}),
		);
		sim.move('p1', 'inc');
		sim.move('p1', 'inc');
		expect(sim.state).toEqual({ n: 2, seen: [1, 2] });
	});

	it('transforms state before and the view after the base view', () => {
		const hidden = defineGame({
			...ticTacToe,
			view: ({ state, playerId }) => ({
				cells: state.cells,
				me: playerId,
			}),
		});
		const game = extendGame(hidden, {
			setup: (_ctx, state): Ext => ({
				...state,
				notes: ['secret'],
				hint: true,
			}),
			view: {
				before: (state) => ({
					...state,
					cells: state.cells.map((c) => c ?? '.'),
				}),
				after: (view, ctx) => ({ ...view, hint: ctx.state.hint }),
			},
		});
		const view = simulate(game).view('p1');
		expect(view.state).toEqual({
			cells: Array(9).fill('.'),
			me: 'p1',
			hint: true,
		});
	});

	it('throws when extending a non-object view', () => {
		const scalar = defineGame({
			name: 'scalar-view',
			players: 2,
			setup: ticTacToe.setup,
			moves: ticTacToe.moves,
			view: () => 42,
		});
		const game = extendGame(scalar, {
			view: { after: (view) => ({ value: view }) },
		});
		expect(() => simulate(game).view('p1')).toThrow(/JSON object/);
	});

	it('throws when extending a non-object state', () => {
		const scalar = defineGame({
			name: 'scalar',
			players: 1,
			setup: () => 1,
			moves: { noop: () => {} },
		});
		const game = extendGame(scalar, { setup: (_ctx, s) => ({ s }) });
		expect(() => simulate(game)).toThrow(/JSON object/);
	});

	it('wraps endIf with access to the base result', () => {
		const game = extendGame(ticTacToe, {
			endIf: (_ctx, next) => {
				const result = next();
				return result && 'winner' in result && result.winner === 'p2'
					? undefined
					: result;
			},
		});
		const sim = simulate(game);
		for (const [p, c] of [
			['p1', 3],
			['p2', 0],
			['p1', 4],
			['p2', 1],
			['p1', 8],
			['p2', 2],
		] as const)
			sim.move(p, 'place', c);
		expect(sim.status).toBe('active');
	});

	it('merges turn options', () => {
		expect(
			mergeTurnOptions(
				{
					movesPerTurn: 2,
					allowOutOfTurn: ['a'],
					freeMoves: ['x'],
					raceMoves: ['r'],
				},
				{
					allowOutOfTurn: ['b'],
					freeMoves: ['y'],
					raceMoves: ['s'],
					allowUndo: true,
				},
			),
		).toEqual({
			movesPerTurn: 2,
			allowOutOfTurn: ['a', 'b'],
			freeMoves: ['x', 'y'],
			raceMoves: ['r', 's'],
			allowUndo: true,
		});
		expect(
			mergeTurnOptions({ allowOutOfTurn: true }, { freeMoves: ['y'] }),
		).toMatchObject({ allowOutOfTurn: true });
		expect(
			mergeTurnOptions({ allowOutOfTurn: true }, { allowOutOfTurn: false }),
		).toMatchObject({ allowOutOfTurn: false });
		const game = extendGame(ticTacToe, {
			moves: { ping: () => {} },
			turn: { freeMoves: ['ping'] },
		});
		const sim = simulate(game);
		expect(sim.move('p2', 'ping').ok).toBe(true);
		expect(sim.turn.movesMade).toBe(0);
	});

	it('preserves extra properties and rulesVersion of the base game', () => {
		const base = Object.assign(
			defineGame({ ...ticTacToe, rulesVersion: '7' }),
			{ helper: () => 'kept' },
		);
		const game = extendGame(base, { name: 'x' });
		expect(game.helper()).toBe('kept');
		expect(game.rulesVersion).toBe('7');
		expect(extendGame(base, { rulesVersion: '8' }).rulesVersion).toBe('8');
		expect('view' in extendGame(ticTacToe, {})).toBe(false);
	});
});
