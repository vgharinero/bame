import { expect, it } from 'vitest';
import {
	defineGame,
	type EndIfContext,
	type GameResult,
	type MoveContext,
} from '../engine/index.js';
import { simulate } from '../testing/index.js';
import { createBame } from './create-bame.js';

interface State {
	result?: GameResult;
}
const setup = (): State => ({});
const end = ({ state }: MoveContext<State>, result: GameResult) => {
	state.result = result;
};
const endIf = ({ state }: EndIfContext<State>) => state.result;
const game = defineGame({
	name: 'results',
	players: { min: 2, max: 4 },
	setup,
	moves: { end },
	endIf,
});

const WIN = { wins: 1, losses: 0, draws: 0, totalGames: 1 };
const LOSS = { wins: 0, losses: 1, draws: 0, totalGames: 1 };
const DRAW = { wins: 0, losses: 0, draws: 1, totalGames: 1 };

it.each<[string, GameResult, object[]]>([
	['a shared win', { winners: ['a', 'b'] }, [WIN, WIN, LOSS]],
	['a shared defeat', { winners: [] }, [LOSS, LOSS, LOSS]],
	['one winner', { winner: 'a' }, [WIN, LOSS, LOSS]],
	['draw: true', { draw: true, rankings: ['a'] }, [DRAW, DRAW, DRAW]],
	['winner: null', { winner: null }, [DRAW, DRAW, DRAW]],
])('records %s in player stats, live and rebuilt', async (_, result, stats) => {
	const bame = createBame({ games: [game] });
	const lobby = await bame.lobbies.create({ userId: 'a', game: game.name });
	for (const userId of ['b', 'c'])
		await bame.lobbies.join({ userId, lobbyId: lobby.id });
	const match = await bame.lobbies.start({ userId: 'a', lobbyId: lobby.id });
	const outcome = await bame.matches.move({
		userId: 'a',
		matchId: match.id,
		move: 'end',
		args: [result],
	});
	expect(outcome).toMatchObject({ ok: true, view: { result } });

	const read = () =>
		Promise.all(
			['a', 'b', 'c'].map(async (id) => (await bame.profiles.get(id))?.stats),
		);
	expect(await read()).toEqual(stats);
	await bame.profiles.rebuildStats();
	expect(await read()).toEqual(stats);
});

it('rejects a result naming a winner who is not in the match', () => {
	const sim = simulate(game, { players: ['a', 'b'] });
	expect(sim.move('a', 'end', { winners: ['a', 'ghost'] })).toMatchObject({
		ok: false,
		code: 'UNKNOWN_PLAYER',
		params: { playerId: 'ghost' },
	});
	expect(sim.status).toBe('active');
});
