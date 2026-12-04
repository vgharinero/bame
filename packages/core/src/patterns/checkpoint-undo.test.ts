import { describe, expect, it } from 'vitest';
import { defineGame } from '../engine/define-game.js';
import type { MoveContext } from '../engine/types.js';
import { simulate } from '../testing/index.js';
import {
	captureCheckpoint,
	clearCheckpoint,
	hasCheckpoint,
	restoreCheckpoint,
	stripCheckpoint,
	withCheckpointUndo,
} from './index.js';

interface HiddenCardGameState {
	deck: string[];
	hands: Record<string, string[]>;
	placed: Record<string, number>;
	rolls: number[];
	checkpoint: string | null;
	transientRef?: string;
}

describe('@bame/core/patterns checkpoint snapshot undo', () => {
	const game = defineGame({
		name: 'hidden-undo-demo',
		players: 2,
		turn: { movesPerTurn: Number.MAX_SAFE_INTEGER },
		setup: ({ players, random }) => ({
			deck: random.shuffle(['knight', 'victory', 'monopoly', 'plenty']),
			hands: Object.fromEntries(players.map((p) => [p.id, []])),
			placed: Object.fromEntries(players.map((p) => [p.id, 0])),
			rolls: [],
			checkpoint: null,
			transientRef: 'runtime-only',
		}),
		moves: withCheckpointUndo(
			{
				placePiece(ctx: MoveContext<HiddenCardGameState>, count: number) {
					if (count <= 0) return ctx.invalid('Count must be positive');
					ctx.state.placed[ctx.player.id] += count;
					return ctx.keepTurn();
				},
				drawSecretCard(ctx: MoveContext<HiddenCardGameState>) {
					const card = ctx.state.deck.shift();
					if (!card) return ctx.invalid('Deck empty');
					ctx.state.hands[ctx.player.id].push(card);
					return ctx.keepTurn();
				},
				rollDice(ctx: MoveContext<HiddenCardGameState>) {
					ctx.state.rolls.push(ctx.random.int(1, 6));
					return ctx.keepTurn();
				},
				endTurn(ctx: MoveContext<HiddenCardGameState>) {
					return ctx.endTurn();
				},
			},
			{
				reversible: ['placePiece'],
				preserveKeys: ['transientRef'],
			},
		),
		view: ({ state, playerId }) => ({
			...stripCheckpoint(state),
			deck: state.deck.length,
			hands: Object.fromEntries(
				Object.entries(state.hands).map(([id, cards]) => [
					id,
					id === playerId ? cards : cards.length,
				]),
			),
			canUndo: hasCheckpoint(state),
		}),
	});

	it('undoes deterministic reversible moves without replaying RNG or leaking hidden draws', () => {
		const sim = simulate(game, {
			players: ['alice', 'bob'],
			seed: 'undo-seed',
		});

		const initialDeck = [...sim.state.deck];
		expect(sim.view('alice').state.canUndo).toBe(false);
		expect('checkpoint' in sim.view('alice').state).toBe(false);

		// Reversible placement sets checkpoint
		expect(sim.move('alice', 'placePiece', 2).ok).toBe(true);
		expect(sim.state.placed.alice).toBe(2);
		expect(sim.view('alice').state.canUndo).toBe(true);

		// Invalid move must not wipe existing checkpoint
		expect(sim.move('alice', 'placePiece', -1).ok).toBe(false);
		expect(sim.view('alice').state.canUndo).toBe(true);

		// Undo restores state and preserves transient keys
		expect(sim.move('alice', 'undo').ok).toBe(true);
		expect(sim.state.placed.alice).toBe(0);
		expect(sim.state.deck).toEqual(initialDeck);
		expect(sim.state.transientRef).toBe('runtime-only');
		expect(sim.view('alice').state.canUndo).toBe(false);

		// Second undo fails cleanly
		expect(sim.move('alice', 'undo')).toMatchObject({
			ok: false,
			code: 'NOTHING_TO_UNDO',
		});
	});

	it('drops checkpoint after hidden card draws, RNG rolls, or turn end', () => {
		const sim = simulate(game, {
			players: ['alice', 'bob'],
			seed: 'undo-seed-2',
		});

		expect(sim.move('alice', 'placePiece', 1).ok).toBe(true);
		expect(sim.view('alice').state.canUndo).toBe(true);

		// Drawing a hidden card drops any prior placement checkpoint
		expect(sim.move('alice', 'drawSecretCard').ok).toBe(true);
		expect(sim.state.hands.alice).toHaveLength(1);
		expect(sim.view('alice').state.canUndo).toBe(false);
		expect(sim.move('alice', 'undo')).toMatchObject({
			ok: false,
			code: 'NOTHING_TO_UNDO',
		});

		// Rolling dice also drops a prior checkpoint
		expect(sim.move('alice', 'placePiece', 1).ok).toBe(true);
		expect(sim.move('alice', 'rollDice').ok).toBe(true);
		expect(sim.view('alice').state.canUndo).toBe(false);

		// Ending turn drops checkpoint so Bob cannot undo Alice's move
		expect(sim.move('alice', 'placePiece', 1).ok).toBe(true);
		expect(sim.move('alice', 'endTurn').ok).toBe(true);
		expect(sim.turn.currentPlayerId).toBe('bob');
		expect(sim.view('bob').state.canUndo).toBe(false);
		expect(sim.move('bob', 'undo')).toMatchObject({
			ok: false,
			code: 'NOTHING_TO_UNDO',
		});
	});

	it('supports direct captureCheckpoint / restoreCheckpoint / clearCheckpoint and rejects stale turn envelopes', () => {
		const singleMoveTurnGame = defineGame({
			name: 'single-move-turn',
			players: 2,
			setup: () => ({ score: 0, checkpoint: null as string | null }),
			moves: withCheckpointUndo(
				{
					// Note: forgets to call ctx.keepTurn(), so runner advances turn!
					increment: (ctx) => {
						ctx.state.score += 1;
					},
					pass: () => undefined,
				},
				{ reversible: ['increment'] },
			),
		});

		const sim = simulate(singleMoveTurnGame, { players: ['alice', 'bob'] });
		expect(sim.move('alice', 'increment').ok).toBe(true);
		// Turn advanced to Bob, then Bob passes back to Alice on turn 3
		expect(sim.turn.currentPlayerId).toBe('bob');
		expect(sim.move('bob', 'pass').ok).toBe(true);
		expect(sim.turn.currentPlayerId).toBe('alice');
		expect(sim.turn.number).toBe(3);
		// Turn-stamped envelope prevents Alice from undoing turn 1 on turn 3!
		expect(sim.move('alice', 'undo')).toMatchObject({
			ok: false,
			code: 'NOTHING_TO_UNDO',
		});

		const raw = captureCheckpoint(
			{ count: 4, checkpoint: 'old', secret: 9 },
			{ omitKeys: ['secret'] },
		);
		expect(JSON.parse(raw)).toEqual({ count: 4 });
		const state = { count: 4, checkpoint: raw };
		expect(hasCheckpoint(state)).toBe(true);
		clearCheckpoint(state);
		expect(hasCheckpoint(state)).toBe(false);
	});

	it('respects immutable state returns and custom afterMove / canUndo guards', () => {
		const immutableGame = defineGame({
			name: 'immutable-checkpoint',
			players: 2,
			turn: { movesPerTurn: Number.MAX_SAFE_INTEGER },
			setup: () => ({
				count: 0,
				locked: false,
				checkpoint: null as string | null,
			}),
			moves: withCheckpointUndo(
				{
					bump: ({ state, keepTurn }) => {
						keepTurn();
						return { ...state, count: state.count + 1 };
					},
				},
				{
					reversible: ['bump'],
					afterMove: (_ctx, nextState) => !nextState.locked,
					canUndo: ({ state }) => (state.locked ? { code: 'LOCKED' } : true),
				},
			),
		});

		const sim = simulate(immutableGame, { players: ['a', 'b'] });
		expect(sim.move('a', 'bump').ok).toBe(true);
		expect(sim.state.count).toBe(1);
		expect(hasCheckpoint(sim.state)).toBe(true);
		expect(sim.move('a', 'undo').ok).toBe(true);
		expect(sim.state.count).toBe(0);
	});

	it('handles standalone restoreCheckpoint with waitFor clearing', () => {
		const manualGame = defineGame({
			name: 'manual-undo',
			players: 2,
			turn: { movesPerTurn: Number.MAX_SAFE_INTEGER },
			setup: () => ({ value: 0, checkpoint: null as string | null }),
			moves: {
				stage(ctx) {
					ctx.state.checkpoint = captureCheckpoint(ctx.state);
					ctx.state.value = 42;
					ctx.waitFor('bob');
					return ctx.keepTurn();
				},
				undo(ctx) {
					return restoreCheckpoint(ctx);
				},
			},
		});

		const sim = simulate(manualGame, { players: ['alice', 'bob'] });
		expect(sim.move('alice', 'stage').ok).toBe(true);
		expect(sim.turn.waitingFor).toEqual(['bob']);
		expect(sim.move('alice', 'undo').ok).toBe(true);
		expect(sim.state.value).toBe(0);
		expect(sim.turn.waitingFor).toBeUndefined();
	});
});
