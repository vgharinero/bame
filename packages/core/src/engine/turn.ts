import type {
	MatchStatus,
	OutOfTurnContext,
	TurnOptions,
	TurnState,
} from './types.js';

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

/**
 * Turn-order check shared by the engine and clients: `true` when `playerId`
 * may call `move` now because it is their turn, the match waits on them, the
 * move is free, or `allowOutOfTurn` permits it.
 */
export function isTurnAllowed(
	options: TurnOptions<string> | undefined,
	move: string,
	ctx: OutOfTurnContext,
): boolean {
	if (ctx.turn.currentPlayerId === ctx.playerId) return true;
	if (ctx.turn.waitingFor?.includes(ctx.playerId)) return true;
	if (options?.freeMoves?.includes(move)) return true;
	return allowsOutOfTurn(options?.allowOutOfTurn, move, ctx);
}

/** Evaluate an `allowOutOfTurn` option (boolean, move list or policy function). */
export function allowsOutOfTurn(
	allow: TurnOptions<string>['allowOutOfTurn'],
	move: string,
	ctx: OutOfTurnContext,
): boolean {
	if (typeof allow === 'function') return allow(move, ctx);
	if (Array.isArray(allow)) return allow.includes(move);
	return allow === true;
}
