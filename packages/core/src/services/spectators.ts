import { type Game, type Match, viewFor } from '../engine/index.js';
import { assertJson, type Realtime } from '../store/index.js';
import { bestEffort, type ErrorReporter } from './errors.js';

/** Carries the view of someone without a seat (`playerId: null`). */
export const matchSpectatorChannel = (matchId: string) =>
	`match:${encodeURIComponent(matchId)}:spectators`;

/**
 * Send spectators their view of a stored match. A `view` that cannot handle
 * `playerId: null` is reported and leaves them without this update; it never
 * affects the players.
 */
export const publishSpectatorView = (
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game registry
	game: Game<any, any, any, any>,
	match: Match,
	realtime: Realtime,
	onError?: ErrorReporter,
	eventId?: string,
): Promise<void> =>
	bestEffort(
		() => {
			const view = viewFor(game, match, null);
			assertJson(view, 'view');
			return realtime.publish(matchSpectatorChannel(match.id), {
				version: match.version,
				view,
			});
		},
		{
			matchId: match.id,
			...(eventId ? { eventId } : {}),
			operation: 'match.spectatorView',
		},
		onError,
	);
