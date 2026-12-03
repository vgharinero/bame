import type { MatchStatus, TurnState } from './types.js';

/**
 * Players the match is currently waiting on: the `turn.waitingFor` interrupt
 * list when set (out-of-turn responses), otherwise the current player.
 */
export function awaitingPlayers(
	turn: Pick<TurnState, 'currentPlayerId' | 'waitingFor'>,
): string[] {
	return turn.waitingFor?.length
		? [...turn.waitingFor]
		: [turn.currentPlayerId];
}

/** `true` when an active, non-eliminated `playerId` is one the match is waiting on. */
export function isAwaitingPlayer(
	match: { status: MatchStatus; turn: TurnState },
	playerId: string,
): boolean {
	return (
		match.status === 'active' &&
		!match.turn.eliminated?.includes(playerId) &&
		awaitingPlayers(match.turn).includes(playerId)
	);
}
