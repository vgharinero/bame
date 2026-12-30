import type { GameResult } from './types.js';

export type PlayerOutcome = 'win' | 'loss' | 'draw';

/** Everyone who won: one player, several, or nobody (a draw, or a shared defeat). */
export function resultWinners(result: GameResult): string[] {
	if (result.winners) return [...result.winners];
	return result.winner ? [result.winner] : [];
}

/** Did `playerId` win, lose or draw? */
export function playerOutcome(
	result: GameResult,
	playerId: string,
): PlayerOutcome {
	if (resultWinners(result).includes(playerId)) return 'win';
	const draw =
		!result.winners &&
		(result.winner === null || ('draw' in result && result.draw === true));
	return draw ? 'draw' : 'loss';
}
