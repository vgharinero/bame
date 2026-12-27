import { awaitingPlayers } from './turn.js';
import type {
	Game,
	Match,
	MoveMap,
	TimeoutAction,
	TurnTimeoutContext,
} from './types.js';

type TimedMatch<TState, TConfig> = Pick<
	Match<TState, TConfig>,
	'status' | 'state' | 'players' | 'turn' | 'config'
>;

const timeoutContext = <TState, TConfig>(
	match: TimedMatch<TState, TConfig>,
): TurnTimeoutContext<TState, TConfig> =>
	structuredClone({
		state: match.state,
		players: match.players,
		turn: match.turn,
		config: match.config,
	});

/** When a turn or question that starts `now` runs out of time, if the game limits it. */
export const turnDeadline = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: TimedMatch<TState, TConfig>,
	now: number,
): number | undefined => {
	if (!game.turnTimeout || match.status !== 'active') return undefined;
	const { ms } = game.turnTimeout;
	const limit = typeof ms === 'function' ? ms(timeoutContext(match)) : ms;
	return limit !== undefined && Number.isFinite(limit) && limit > 0
		? now + limit
		: undefined;
};

/** `true` when an active match has passed its deadline. */
export const isOverdue = (
	match: Pick<Match, 'status' | 'deadline'>,
	now: number = Date.now(),
): boolean =>
	match.status === 'active' &&
	match.deadline !== undefined &&
	now >= match.deadline;

/** The next awaited player of an overdue match and what the game does for them. */
export const nextTimeout = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
):
	| { playerId: string; action: TimeoutAction<keyof TMoves & string> }
	| undefined => {
	const playerId = awaitingPlayers(match.turn)[0];
	const player = match.players.find((p) => p.id === playerId);
	if (!game.turnTimeout || !player) return undefined;
	return {
		playerId,
		action: game.turnTimeout.action({
			...timeoutContext(match),
			player: { ...player },
		}),
	};
};
