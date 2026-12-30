import { type Game, type Match, viewFor } from '../engine/index.js';
import { assertJson, type Realtime } from '../store/index.js';
import { bestEffort, type ErrorReporter } from './errors.js';

/** Carries the view of someone without a seat (`playerId: null`). */
export const matchSpectatorChannel = (matchId: string) =>
	`match:${encodeURIComponent(matchId)}:spectators`;

/**
 * Send spectators (and the channel `alsoTo`) their view of a stored match. A `view` that cannot handle
 * `playerId: null` is reported and leaves them without this update; it never
 * affects the players.
 */
export const publishSpectatorView = (
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game registry
	game: Game<any, any, any, any>,
	match: Match,
	realtime: Realtime,
	onError?: ErrorReporter,
	{ eventId, alsoTo }: { eventId?: string; alsoTo?: string } = {},
): Promise<void> =>
	bestEffort(
		async () => {
			const view = viewFor(game, match, null);
			assertJson(view, 'view');
			const snapshot = { version: match.version, view };
			await realtime.publish(matchSpectatorChannel(match.id), snapshot);
			if (alsoTo) await realtime.publish(alsoTo, snapshot);
		},
		{
			matchId: match.id,
			...(eventId ? { eventId } : {}),
			operation: 'match.spectatorView',
		},
		onError,
	);
