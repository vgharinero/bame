import { expect, it } from 'vitest';
import {
	applyMove,
	createMatch,
	defineGame,
	forfeitMatch,
	type Match,
	type MoveContext,
	undoMove,
} from './index.js';

interface State {
	rolls: number[];
	total: number;
}

let calls = 0;
const roll = ({ state, random, turn, keepTurn }: MoveContext<State>) => {
	calls += 1;
	const value = random.int(1, 6);
	state.rolls = [...state.rolls, value].slice(-5);
	state.total += value;
	// Two rolls per turn, so a player can undo twice in a row.
	if (turn.movesMade === 0) return keepTurn();
};

const spec = {
	name: 'long-undo',
	players: 2,
	setup: (): State => ({ rolls: [], total: 0 }),
	moves: { roll },
	turn: { allowUndo: true, movesPerTurn: 2 },
	turnTimeout: {
		ms: 30_000,
		bank: { ms: 60_000, incrementMs: 500 },
		action: () => 'forfeit' as const,
	},
};
const game = defineGame(spec);

/** Every match from the start to `count` moves, 100 ms apart. */
function play(count: number, rules: typeof game = game): Match<State>[] {
	const matches = [
		createMatch(rules, {
			players: ['a', 'b'],
			seed: 'long',
			now: 0,
		}) as Match<State>,
	];
	for (let i = 1; i <= count; i++) {
		const match = matches[i - 1];
		const outcome = applyMove(
			rules,
			match as never,
			match.turn.currentPlayerId,
			'roll',
			[],
			i * 100,
		);
		if (!outcome.ok) throw new Error(outcome.error);
		// Stored and read back, as on a server.
		matches.push(JSON.parse(JSON.stringify(outcome.match)));
	}
	return matches;
}

function undo(match: Match<State>, now: number): Match<State> {
	const last = match.history.at(-1)?.playerId ?? '';
	const outcome = undoMove(game, match as never, last, now);
	if (!outcome.ok) throw new Error(outcome.error);
	return JSON.parse(JSON.stringify(outcome.match));
}

it('undoes from a checkpoint exactly as from the start', () => {
	const matches = play(204);
	for (const length of [99, 100, 101, 102, 150, 200, 201, 202, 204]) {
		const match = matches[length];
		const now = length * 100 + 50;
		const { checkpoint: _, ...bare } = match;
		const { checkpoint: kept, ...undone } = undo(match, now);
		const { checkpoint: _full, ...expected } = undo(bare, now);
		expect(undone).toEqual(expected);
		expect(undone.state).toEqual(matches[length - 1].state);
		expect(kept?.moves ?? 0).toBe(Math.floor((length - 1) / 100) * 100);
	}
});

it('keeps undoing and playing on after crossing a checkpoint', () => {
	const matches = play(202);
	let match = undo(undo(matches[202], 20_300), 20_400);
	expect(match.state).toEqual(matches[200].state);
	match = undo(match, 20_500);
	expect(match.state).toEqual(matches[199].state);
	expect(match.checkpoint?.moves).toBe(100);
	const again = applyMove(game, match as never, 'b', 'roll', [], 20_600);
	expect(again.ok && again.match.state).toEqual(matches[200].state);
	expect(again.ok && again.match.checkpoint?.moves).toBe(100);
});

it('replays only the moves since the checkpoint', () => {
	const matches = play(450);
	for (const [length, replayed] of [
		[450, 49],
		[401, 0],
		[400, 99],
	]) {
		calls = 0;
		undo(matches[length], 45_100);
		expect(calls).toBe(replayed);
	}
});

it('keeps no checkpoint without undo or after the end', () => {
	const noUndo = defineGame({ ...spec, turn: { movesPerTurn: 2 } });
	expect(play(101, noUndo as typeof game)[101].checkpoint).toBeUndefined();
	const match = play(101)[101];
	expect(match.checkpoint?.moves).toBe(100);
	const ended = forfeitMatch(game, match as never, 'a', 10_200);
	expect(ended.ok && ended.match.status).toBe('finished');
	expect(ended.ok && ended.match.checkpoint).toBeUndefined();
});
