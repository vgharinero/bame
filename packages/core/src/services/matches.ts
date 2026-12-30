import { BameError, type ErrorResult } from '../engine/errors.js';
import {
	type ApplyMoveOutcome,
	applyMove,
	applyTimeout,
	assignSeat,
	awaitingPlayers,
	controllerOf,
	forfeitMatch,
	type Game,
	type GameNotification,
	isAwaitingPlayer,
	isMatchPlayer,
	isOverdue,
	isRaceMove,
	type Match,
	type MatchStatus,
	type MatchView,
	type MoveArgs,
	type MoveMap,
	restoreMatch,
	seatOf,
	type TurnOptions,
	undoMove,
	viewFor,
} from '../engine/index.js';
import {
	assertJson,
	canonicalJson,
	matchesQuery,
	type Realtime,
	type Storage,
	type StorageOperation,
	type SubscriptionOptions,
	type Unsubscribe,
	type VersionedSnapshot,
} from '../store/index.js';
import { retryOnConflict } from './conflicts.js';
import { bestEffort, type ErrorReporter } from './errors.js';
import { findMatches } from './find-matches.js';
import { matchPlayerChannel } from './lobbies.js';
import { prepareResultWrites, profileChannel } from './profiles.js';
import { matchSpectatorChannel, publishSpectatorView } from './spectators.js';

export const userNotificationChannel = (userId: string) =>
	`user:${encodeURIComponent(userId)}:notifications`;

export interface MoveInput<
	// biome-ignore lint/suspicious/noExplicitAny: generic default
	TMoves extends MoveMap<any> = MoveMap<any>,
	K extends keyof TMoves & string = keyof TMoves & string,
> {
	requestId?: string;
	expectedVersion?: number;
	userId: string;
	matchId: string;
	move: K;
	args?: MoveArgs<TMoves[K]>;
}

export interface MatchActionInput {
	requestId?: string;
	expectedVersion?: number;
	userId: string;
	matchId: string;
}

export interface AssignSeatInput {
	matchId: string;
	/** The seat to hand over (`players[].id` in views). */
	playerId: string;
	/** Who controls it from now on: a person or a bot. */
	userId: string;
}

export type AssignSeatResult = { ok: true; version: number } | ErrorResult;

export interface ListMatchesFilter {
	/** Only return matches where this user is a participant (and project the view for this user) */
	userId?: string;
	/** Only return active matches currently waiting on this user's turn or action (`turn.waitingFor` / `turn.currentPlayerId`) */
	waitingForUserId?: string;
	/** Filter by match status (`'active'` or `'finished'`) */
	status?: MatchStatus;
	/** Filter by game name (`game.name`) */
	game?: string;
	/**
	 * Return at most this many, the most recently updated first. Default: all of
	 * them, or 100 (also the most you can ask for) through `createBameClient`.
	 */
	limit?: number;
	/**
	 * Return the matches that follow this one: pass the last match of the
	 * previous page. A page shorter than `limit` is the last one.
	 */
	after?: Pick<MatchView, 'id' | 'updatedAt'>;
}

export interface BameMoveHookEvent {
	eventId: string;
	requestId?: string;
	match: Match;
	previousMatch: Match;
	/** The seat that moved; `controllerOf(match, playerId)` is its user. */
	playerId: string;
	move: string;
	args: unknown[];
	turnChanged: boolean;
	nextPlayerId: string;
	notifications: GameNotification[];
	/** Set when the server made this move because the player ran out of time. */
	timedOut?: true;
}

export interface BameHooks {
	/** Invoked after a persisted transition to finished, including forfeits. */
	onMatchEnd?: (event: BameMatchEndHookEvent) => void | Promise<void>;
	/**
	 * Invoked on the server after any valid move is persisted.
	 * Ideal for sending push notifications, emails, or webhooks in multi-day async games
	 * when `event.turnChanged` is `true` or when `event.match.status === 'finished'`.
	 */
	onMove?: (event: BameMoveHookEvent) => void | Promise<void>;
	/**
	 * Invoked for each notification emitted via `ctx.notify(...)` inside a move
	 * (e.g. trade offers or discard requests). Alert
	 * `notification.toUserIds ?? notification.toPlayerIds`.
	 */
	onNotify?: (notification: GameNotification) => void | Promise<void>;
}

export interface BameMatchEndHookEvent {
	eventId: string;
	requestId?: string;
	match: Match;
	previousMatch: Match;
	playerId: string;
	action: 'move' | 'undo' | 'forfeit';
	/** Set when the server acted because the player ran out of time. */
	timedOut?: true;
}

export type MoveResult<TView = unknown> =
	| {
			ok: true;
			view: MatchView<TView>;
			appliedVersion: number;
			duplicate: boolean;
	  }
	| ErrorResult;
export interface MatchesServiceOptions {
	/** Enables `load`/`getFull` (dev tooling only; never on servers). */
	allowMatchLoad?: boolean;
}

// biome-ignore lint/suspicious/noExplicitAny: heterogeneous registry
type AnyGame = Game<any, any, any, any>;

interface CommittedAction {
	kind: 'move' | 'undo' | 'forfeit';
	playerId: string;
	move?: string;
	args?: unknown[];
	requestId?: string;
	timedOut?: true;
}

/**
 * Whether an action decided at `expectedVersion` still means the same now.
 * Leaving does not depend on the state. An answer to `waitFor` holds while its
 * player is still being asked the same question, however many others answered
 * in between. A `raceMoves` move is left to its own rules. Anything else needs
 * the current version.
 */
const isStale = (
	game: AnyGame,
	{ kind, move = '' }: { kind: CommittedAction['kind']; move?: string },
	match: Match,
	playerId: string,
	expectedVersion: number,
): boolean => {
	if (expectedVersion === match.version) return false;
	if (expectedVersion > match.version) return true;
	if (kind === 'forfeit') return false;
	if (
		kind === 'move' &&
		isRaceMove(game.turn as TurnOptions<string> | undefined, move)
	)
		return false;
	const askedAt = match.turn.waitingFor?.includes(playerId)
		? match.waitingSince?.[playerId]
		: undefined;
	return kind !== 'move' || askedAt === undefined || expectedVersion < askedAt;
};

export const createMatchesService = (
	games: Map<string, AnyGame>,
	storage: Storage,
	realtime: Realtime,
	hooks?: BameHooks,
	onError?: ErrorReporter,
	options: MatchesServiceOptions = {},
) => {
	const requireLoad = () => {
		if (!options.allowMatchLoad)
			throw new BameError({
				code: 'MATCH_LOAD_DISABLED',
				message: 'Match loading is disabled (createBame({ allowMatchLoad }))',
			});
	};
	const requireGame = (name: string) => {
		const game = games.get(name);
		if (!game) throw new Error(`Unknown game ${name}`);
		return game;
	};
	/**
	 * What every player is about to see. Built before the write, so a broken
	 * game view cannot produce an ambiguous success.
	 */
	const viewsOf = (game: AnyGame, match: Match) =>
		match.players.map(({ id: playerId }) => {
			const view = viewFor(game, match, playerId);
			assertJson(view, 'view');
			return { playerId, view };
		});
	const publishViews = async (
		match: Match,
		views: ReturnType<typeof viewsOf>,
		context: { matchId: string; eventId?: string },
	) => {
		for (const { playerId, view } of views)
			await bestEffort(
				() =>
					realtime.publish(
						matchPlayerChannel(match.id, controllerOf(match, playerId)),
						{ version: match.version, view },
					),
				{ ...context, operation: 'match.publish' },
				onError,
			);
	};
	const turnNotification = (
		match: Match,
		eventId: string,
		fromPlayerId: string,
		toPlayerIds: string[],
	): GameNotification => ({
		id: JSON.stringify([eventId, 'turn']),
		matchId: match.id,
		game: match.game,
		fromPlayerId,
		toPlayerIds,
		type: 'your_turn',
		message: `Action required from you in ${match.game}!`,
		timestamp: match.updatedAt,
	});
	/** Say which users to reach where a recipient's seat was handed over. */
	const addressed = (
		match: Match,
		notification: GameNotification,
	): GameNotification => {
		const { toPlayerIds } = notification;
		const toUserIds = toPlayerIds.map((id) => controllerOf(match, id));
		return toUserIds.some((id, i) => id !== toPlayerIds[i])
			? { ...notification, toUserIds }
			: notification;
	};
	const notify = async (
		notifications: readonly GameNotification[],
		context: { matchId: string; eventId: string },
	) => {
		for (const notification of notifications) {
			for (const id of notification.toUserIds ?? notification.toPlayerIds)
				await bestEffort(
					() => realtime.publish(userNotificationChannel(id), notification),
					{ ...context, operation: 'notification.publish' },
					onError,
				);
			await bestEffort(
				() => hooks?.onNotify?.(structuredClone(notification)),
				{ ...context, operation: 'hook.onNotify' },
				onError,
			);
		}
	};
	/** Persist an accepted action, then publish views, notifications and hooks. */
	const commit = async (
		game: AnyGame,
		match: Match,
		outcome: Extract<ApplyMoveOutcome, { ok: true }>,
		action: CommittedAction,
	) => {
		const { kind, timedOut } = action;
		const eventId = JSON.stringify([match.id, outcome.match.version, kind]);
		const notifications = outcome.notifications.map((n, i) =>
			addressed(match, { ...n, id: JSON.stringify([eventId, i]) }),
		);
		if (kind !== 'undo' && outcome.match.status === 'active') {
			const before = new Set(awaitingPlayers(match.turn));
			// "Someone left" goes to everyone, so it does not replace a turn alert.
			const notified = new Set(
				outcome.notifications
					.filter((n) => n.type !== 'forfeit')
					.flatMap((n) => n.toPlayerIds),
			);
			const recipients = awaitingPlayers(outcome.match.turn).filter(
				(id) => id !== action.playerId && !before.has(id) && !notified.has(id),
			);
			if (recipients.length)
				notifications.push(
					addressed(
						match,
						turnNotification(
							outcome.match,
							eventId,
							action.playerId,
							recipients,
						),
					),
				);
		}
		assertJson(notifications, 'notifications');
		const views = viewsOf(game, outcome.match);
		const resultWrites =
			outcome.match.status === 'finished'
				? await prepareResultWrites(storage, outcome.match)
				: { operations: [], profiles: [] };
		const operations: StorageOperation[] = [
			{
				type: 'update',
				collection: 'matches',
				doc: outcome.match,
				expectedVersion: match.version,
			},
			...resultWrites.operations,
		];
		await storage.commit(operations);
		const context = { matchId: match.id, eventId };
		for (const profile of resultWrites.profiles)
			await bestEffort(
				() => realtime.publish(profileChannel(profile.id), profile),
				{ ...context, operation: 'profile.publish' },
				onError,
			);
		await publishViews(outcome.match, views, context);
		await publishSpectatorView(game, outcome.match, realtime, onError, {
			eventId,
		});
		await notify(notifications, context);
		if (kind === 'move')
			await bestEffort(
				() =>
					hooks?.onMove?.({
						eventId,
						requestId: action.requestId,
						match: structuredClone(outcome.match),
						previousMatch: structuredClone(match),
						playerId: action.playerId,
						move: action.move ?? '',
						args: structuredClone(action.args ?? []),
						turnChanged:
							outcome.match.status === 'active' &&
							(outcome.match.turn.number !== match.turn.number ||
								outcome.match.turn.currentPlayerId !==
									match.turn.currentPlayerId),
						nextPlayerId: outcome.match.turn.currentPlayerId,
						notifications: structuredClone(notifications),
						...(timedOut ? { timedOut } : {}),
					}),
				{ ...context, operation: 'hook.onMove' },
				onError,
			);
		if (outcome.match.status === 'finished' && match.status !== 'finished')
			await bestEffort(
				() =>
					hooks?.onMatchEnd?.({
						eventId,
						requestId: action.requestId,
						match: structuredClone(outcome.match),
						previousMatch: structuredClone(match),
						playerId: action.playerId,
						action: kind,
						...(timedOut ? { timedOut } : {}),
					}),
				{ ...context, operation: 'hook.onMatchEnd' },
				onError,
			);
		return views;
	};

	/**
	 * Act for every player an overdue match is waiting on, one version each.
	 * Returns `true` when it changed the match.
	 */
	const settleOverdue = async (matchId: string): Promise<boolean> => {
		let changed = false;
		// Ends because every player acted for has time again, or is no longer awaited.
		while (
			await retryOnConflict(
				async () => {
					const match = await storage.get<Match>('matches', matchId);
					if (!match || !isOverdue(match)) return false;
					const game = requireGame(match.game);
					const outcome = applyTimeout(game, match);
					if (!outcome) return false;
					if (!outcome.ok)
						throw new BameError({
							code: outcome.code ?? 'MOVE_DENIED',
							message: `turnTimeout action was rejected: ${outcome.error}`,
							params: outcome.params,
						});
					// The action that was just recorded says who it was for and what they did.
					const record = outcome.match.history[match.history.length];
					await commit(game, match, outcome, {
						kind: record.kind ?? 'move',
						playerId: record.playerId,
						move: record.move,
						args: record.args,
						timedOut: true,
					});
					return true;
				},
				() => false,
			)
		)
			changed = true;
		return changed;
	};

	/** Read a match, first acting for anyone whose time has run out. */
	const loadCurrent = async (matchId: string): Promise<Match | null> => {
		const match = await storage.get<Match>('matches', matchId);
		if (!match || !isOverdue(match)) return match;
		await bestEffort(
			() => settleOverdue(matchId),
			{ matchId, operation: 'match.timeout' },
			onError,
		);
		return storage.get<Match>('matches', matchId);
	};

	const act = async <TView>(
		kind: 'move' | 'undo' | 'forfeit',
		input: MatchActionInput & { move?: string; args?: unknown[] },
	): Promise<MoveResult<TView>> => {
		if (
			(input.requestId === undefined) !==
				(input.expectedVersion === undefined) ||
			(input.requestId !== undefined &&
				(!input.requestId ||
					!Number.isSafeInteger(input.expectedVersion) ||
					(input.expectedVersion ?? 0) < 1))
		)
			return {
				ok: false,
				error: 'requestId and expectedVersion must be supplied together',
				code: 'INVALID_REQUEST',
			};
		const canonical = canonicalJson({
			kind,
			actor: input.userId,
			expectedVersion: input.expectedVersion,
			move: input.move,
			args: input.args ?? [],
		});
		const digest = input.requestId
			? Array.from(
					new Uint8Array(
						await crypto.subtle.digest(
							'SHA-256',
							new TextEncoder().encode(canonical),
						),
					),
					(byte) => byte.toString(16).padStart(2, '0'),
				).join('')
			: '';
		return retryOnConflict(
			async (): Promise<MoveResult<TView>> => {
				const match = await loadCurrent(input.matchId);
				if (!match)
					return { ok: false, error: 'Match not found', code: 'NOT_FOUND' };
				const playerId = seatOf(match, input.userId)?.id;
				if (playerId === undefined)
					return {
						ok: false,
						error: 'You are not a player in this match',
						code: 'FORBIDDEN',
					};
				const game = requireGame(match.game);
				const receipt = input.requestId
					? match.receipts?.find(
							(r) =>
								r.actor === input.userId && r.requestId === input.requestId,
						)
					: undefined;
				if (receipt) {
					if (receipt.digest !== digest)
						return {
							ok: false,
							error: 'Request ID was reused with different input',
							code: 'CONFLICT',
						};
					return {
						ok: true,
						view: viewFor(game, match, playerId) as MatchView<TView>,
						appliedVersion: receipt.appliedVersion,
						duplicate: true,
					};
				}
				if (
					input.expectedVersion !== undefined &&
					isStale(
						game,
						{ kind, move: input.move },
						match,
						playerId,
						input.expectedVersion,
					)
				)
					return {
						ok: false,
						error: 'Match changed; refresh before submitting a new action',
						code: 'CONFLICT',
					};
				const outcome =
					kind === 'move'
						? applyMove(
								game,
								match,
								playerId,
								input.move ?? '',
								input.args ?? [],
							)
						: kind === 'undo'
							? undoMove(game, match, playerId)
							: forfeitMatch(game, match, playerId);
				if (!outcome.ok) return outcome;
				if (input.requestId)
					outcome.match.receipts = [
						...(match.receipts ?? []),
						{
							actor: input.userId,
							requestId: input.requestId,
							expectedVersion: match.version,
							appliedVersion: outcome.match.version,
							digest,
						},
					].slice(-64);
				const views = await commit(game, match, outcome, {
					kind,
					playerId,
					move: input.move,
					args: input.args,
					requestId: input.requestId,
				});
				return {
					ok: true,
					view: views.find((v) => v.playerId === playerId)
						?.view as MatchView<TView>,
					appliedVersion: outcome.match.version,
					duplicate: false,
				};
			},
			() => ({
				ok: false,
				error: 'Concurrent updates; retry later',
				code: 'CONFLICT',
			}),
		);
	};
	return {
		/** The view of `userId`, or the spectator view if they have no seat. */
		async get<TView = unknown>(
			matchId: string,
			userId: string | null = null,
		): Promise<MatchView<TView> | null> {
			const match = await loadCurrent(matchId);
			if (!match) return null;

			const game = requireGame(match.game);
			return viewFor(
				game,
				match,
				seatOf(match, userId)?.id ?? null,
			) as MatchView<TView>;
		},

		async list<TView = unknown>(
			filter: ListMatchesFilter = {},
		): Promise<MatchView<TView>[]> {
			const { limit, after } = filter;
			if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
				throw new BameError({
					code: 'INVALID_REQUEST',
					message: 'limit must be a positive integer',
				});
			const userId = filter.userId || undefined;
			const waitingForUserId = filter.waitingForUserId || undefined;
			const wanted = {
				userId,
				waitingForUserId,
				status: filter.status || undefined,
				game: filter.game || undefined,
			};
			if (waitingForUserId && wanted.status === 'finished') return [];
			const filterHere =
				waitingForUserId && userId && userId !== waitingForUserId;
			const found = await findMatches(storage, {
				...(waitingForUserId
					? { waitingForUserId, game: wanted.game }
					: wanted),
				limit: filterHere ? undefined : limit,
				after: after && { at: after.updatedAt, id: after.id },
			});
			// Checked again because the spectator view of a match is not for everyone.
			const matches = found
				.filter((match) => matchesQuery(match, wanted))
				.sort((a, b) => b.updatedAt - a.updatedAt)
				.slice(0, limit);

			return matches.map((m) => {
				const game = requireGame(m.game);
				return viewFor(
					game,
					m,
					seatOf(m, filter.userId)?.id ?? null,
				) as MatchView<TView>;
			});
		},

		move<
			TView = unknown,
			// biome-ignore lint/suspicious/noExplicitAny: generic move inference
			TMoves extends MoveMap<any> = MoveMap<any>,
			K extends keyof TMoves & string = keyof TMoves & string,
		>(input: MoveInput<TMoves, K>) {
			return act<TView>('move', input);
		},
		undo<TView = unknown>(input: MatchActionInput) {
			return act<TView>('undo', input);
		},
		forfeit<TView = unknown>(input: MatchActionInput) {
			return act<TView>('forfeit', input);
		},
		/**
		 * Act for the absent players of every match past its deadline (see
		 * `turnTimeout`) and return how many matches changed. Reading or acting on
		 * a match already does this for that match; call this on a schedule (a cron
		 * job or `setInterval`) so matches nobody has open also move on.
		 */
		async expireDue(): Promise<number> {
			const due = await findMatches(storage, { dueBy: Date.now() });
			let changed = 0;
			for (const { id } of due)
				await bestEffort(
					async () => {
						if (await settleOverdue(id)) changed += 1;
					},
					{ matchId: id, operation: 'match.timeout' },
					onError,
				);
			return changed;
		},
		/**
		 * Hand a seat of an active match to another person or bot. They get
		 * everything its player has, and whoever had it is left as a spectator.
		 * Trusted: it checks no permission, so remote clients cannot call it.
		 * Decide who may, then call it from the server.
		 */
		async assignSeat(input: AssignSeatInput): Promise<AssignSeatResult> {
			const { matchId, playerId, userId } = input;
			if (!userId)
				return {
					ok: false,
					error: 'userId is required',
					code: 'INVALID_REQUEST',
				};
			return retryOnConflict(
				async (): Promise<AssignSeatResult> => {
					const match = await loadCurrent(matchId);
					if (!match)
						return { ok: false, error: 'Match not found', code: 'NOT_FOUND' };
					const game = requireGame(match.game);
					const outcome = assignSeat(match, playerId, userId);
					if (!outcome.ok) return outcome;
					const next = outcome.match;
					if (next === match) return { ok: true, version: match.version };
					const views = viewsOf(game, next);
					await storage.commit([
						{
							type: 'update',
							collection: 'matches',
							doc: next,
							expectedVersion: match.version,
						},
					]);
					const eventId = JSON.stringify([matchId, next.version, 'assignSeat']);
					const context = { matchId, eventId };
					await publishViews(next, views, context);
					await publishSpectatorView(game, next, realtime, onError, {
						eventId,
						// Makes the open streams of whoever had the seat check their access.
						alsoTo: matchPlayerChannel(matchId, controllerOf(match, playerId)),
					});
					if (isAwaitingPlayer(next, playerId))
						await notify(
							[
								addressed(
									next,
									turnNotification(next, eventId, playerId, [playerId]),
								),
							],
							context,
						);
					return { ok: true, version: next.version };
				},
				() => ({
					ok: false,
					error: 'Concurrent updates; retry later',
					code: 'CONFLICT',
				}),
			);
		},
		/**
		 * Live views for `userId`, or the spectator view if they have no seat (or
		 * pass `null`). In-process callers are trusted; `createBameHandler` is
		 * what checks who may watch.
		 */
		subscribe<TView = unknown>(
			matchId: string,
			userId: string | null,
			callback: (
				view: MatchView<TView>,
				version: number,
			) => void | Promise<void>,
			options?: SubscriptionOptions,
		): Unsubscribe {
			type Snapshot = VersionedSnapshot<MatchView<TView>>;
			if (!userId)
				return realtime.subscribe<Snapshot>(
					matchSpectatorChannel(matchId),
					({ view, version }) => callback(view, version),
					options,
				);
			// Who is seated is only known from the match and may change, so listen
			// to both channels and keep only what each is for.
			const ready = new Set<string>();
			const listen = (channel: string, spectating: boolean) =>
				realtime.subscribe<Snapshot>(
					channel,
					({ view, version }) => {
						if (
							spectating ? !isMatchPlayer(view, userId) : view.playerId !== null
						)
							return callback(view, version);
					},
					{
						...options,
						onReady: () => {
							ready.add(channel);
							if (ready.size === 2) return options?.onReady?.();
						},
					},
				);
			const stops = [
				listen(matchSpectatorChannel(matchId), true),
				listen(matchPlayerChannel(matchId, userId), false),
			];
			return () => {
				for (const stop of stops) stop();
			};
		},
		/**
		 * Dev tooling: the stored `Match` with its seed and full history.
		 * Requires `allowMatchLoad`; throws `MATCH_LOAD_DISABLED` otherwise.
		 */
		async getFull<TState = unknown, TConfig = unknown>(
			matchId: string,
		): Promise<Match<TState, TConfig> | null> {
			requireLoad();
			const match = await storage.get<Match<TState, TConfig>>(
				'matches',
				matchId,
			);
			return match ? structuredClone(match) : null;
		},

		/**
		 * Dev tooling: store a whole `Match` (create or overwrite by `id`) and
		 * publish every seat's and the spectators' view, as after a move. Validated like
		 * `restoreMatch`; the stored version is bumped above the existing one
		 * so subscribers accept it. Requires `allowMatchLoad`.
		 */
		async load(match: Match): Promise<void> {
			requireLoad();
			const game = requireGame(match.game);
			const restored = restoreMatch(game, {
				id: match.id,
				...(match.lobbyId ? { lobbyId: match.lobbyId } : {}),
				players: match.players,
				config: match.config,
				seed: match.seed,
				rngState: match.rngState,
				randomProviderId: match.randomProviderId,
				state: match.state,
				turn: match.turn,
				status: match.status,
				...(match.result ? { result: match.result } : {}),
				history: match.history,
				banks: match.banks,
				createdAt: match.createdAt,
			});
			const { doc, views } = await retryOnConflict(async () => {
				const existing = await storage.get<Match>('matches', restored.id);
				// Storage versions advance by exactly one; the loaded match's own version is irrelevant.
				const doc: Match = {
					...restored,
					version: (existing?.version ?? 0) + 1,
				};
				const views = viewsOf(game, doc);
				await storage.commit([
					existing
						? {
								type: 'update',
								collection: 'matches',
								doc,
								expectedVersion: existing.version,
							}
						: { type: 'create', collection: 'matches', doc },
				]);
				return { doc, views };
			});
			await publishViews(doc, views, { matchId: doc.id });
			await publishSpectatorView(game, doc, realtime, onError);
		},

		subscribeNotifications<TData = unknown>(
			userId: string,
			callback: (notification: GameNotification<TData>) => void | Promise<void>,
			options?: SubscriptionOptions,
		): Unsubscribe {
			return realtime.subscribe(
				userNotificationChannel(userId),
				callback,
				options,
			);
		},
	};
};
