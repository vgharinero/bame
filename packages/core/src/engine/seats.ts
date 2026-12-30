import type { ErrorResult } from './errors.js';
import type { Match, MatchView, PlayerRef } from './types.js';

type Seated = Pick<Match, 'players'>;

/** The seat `userId` controls in a match or view, if any. */
export const seatOf = (
	match: Seated,
	userId: string | null | undefined,
): PlayerRef | undefined =>
	userId == null
		? undefined
		: match.players.find((p) => (p.userId ?? p.id) === userId);

/** `true` when `userId` controls a seat in `match`. */
export const isMatchPlayer = (
	match: Seated,
	userId: string | null | undefined,
): boolean => seatOf(match, userId) !== undefined;

/**
 * The user who controls seat `playerId`: whose name to show, whom to alert.
 * It is `playerId` itself unless the seat was handed over (see `assignSeat`).
 */
export const controllerOf = (match: Seated, playerId: string): string =>
	match.players.find((p) => p.id === playerId)?.userId ?? playerId;

/** A seat as game rules see it, without who controls it. */
export const rulesPlayer = ({ id, index }: PlayerRef): PlayerRef => ({
	id,
	index,
});

/** A view as a game's `checkMove` sees it, without who controls each seat. */
export const rulesView = <TView>(view: MatchView<TView>): MatchView<TView> => ({
	...view,
	players: view.players.map(rulesPlayer),
});

/**
 * Hand seat `playerId` to `userId`. The seat keeps its ID, so the state, the
 * turn, the history and the clock stay as they are; only the version moves on.
 * Returns the same match when `userId` already controls the seat.
 */
export const assignSeat = <TState, TConfig>(
	match: Match<TState, TConfig>,
	playerId: string,
	userId: string,
): { ok: true; match: Match<TState, TConfig> } | ErrorResult => {
	if (match.status !== 'active')
		return {
			ok: false,
			error: 'Match is already finished',
			code: 'MATCH_FINISHED',
		};
	if (!match.players.some((p) => p.id === playerId))
		return {
			ok: false,
			error: `Unknown player "${playerId}"`,
			code: 'UNKNOWN_PLAYER',
			params: { playerId },
		};
	if (match.turn.eliminated?.includes(playerId))
		return {
			ok: false,
			error: 'Player has been eliminated',
			code: 'PLAYER_ELIMINATED',
		};
	const current = seatOf(match, userId);
	if (current?.id === playerId) return { ok: true, match };
	if (current)
		return {
			ok: false,
			error: `"${userId}" already controls another seat in this match`,
			code: 'ALREADY_SEATED',
		};
	const version = match.version + 1;
	return {
		ok: true,
		match: {
			...match,
			version,
			players: match.players.map((player) =>
				player.id === playerId
					? {
							...rulesPlayer(player),
							...(userId === playerId ? {} : { userId }),
						}
					: player,
			),
			// An answer the new user prepared before they saw the seat's view is void.
			...(match.waitingSince?.[playerId] === undefined
				? {}
				: { waitingSince: { ...match.waitingSince, [playerId]: version } }),
		},
	};
};
