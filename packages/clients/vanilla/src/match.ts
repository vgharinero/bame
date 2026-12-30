import {
	type BameRuntime,
	canonicalJson,
	canMove as checkCanMove,
	controllerOf,
	type ErrorDetails,
	type ErrorResult,
	type Game,
	type GameResult,
	getErrorDetails,
	isRaceMove,
	isTurnAllowed,
	type ListMatchesFilter,
	MatchFeed,
	type MatchStatus,
	type MatchView,
	type MoveArgs,
	type MoveCheck,
	type MoveResult,
	type MovesOf,
	resultWinners,
	rulesView,
	type StateOf,
	seatOf,
	startLobbyMatch,
	type TurnOptions,
	type TurnState,
	type Unsubscribe,
	type ViewOf,
} from '@bame/core';
import {
	type BoundMoves,
	type ConnectionState,
	createListenerSet,
	isAbortError,
	type ReadableStore,
	randomUuid,
	startPolling,
	toErrorFailure,
	withAbortSignal,
} from './internal.js';

const DEFAULT_SLOW_ACTING_MS = 350;
/** Longest delay `setTimeout` accepts. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** Timers can fire slightly before the wall clock reaches the deadline. */
const DEADLINE_MARGIN_MS = 50;
const DEADLINE_RETRY_MS = 1000;
const MAX_DEADLINE_RETRY_MS = 30_000;
/** The lease shared by every action except race moves. */
const TURN_LEASE = 'turn';

/** Race moves run side by side; only an identical one still in flight is a double tap. */
const raceLease = (move: string, args: unknown[]): string => {
	try {
		return `race:${canonicalJson([move, args])}`;
	} catch {
		return `race:${move}`;
	}
};

export interface MatchStoreSnapshot<TView = unknown> {
	matchId: string | null;
	/** `''` when the store was opened without a user ID. */
	userId: string;
	view: MatchView<TView> | null;
	state: TView | null;
	turn: TurnState | null;
	status: MatchStatus | null;
	result: GameResult | undefined;
	isMyTurn: boolean;
	isWaitingForMe: boolean;
	loading: boolean;
	acting: boolean;
	slowActing: boolean;
	error: string | null;
	errorDetails: ErrorDetails | null;
	connection: ConnectionState;
}

export interface CreateMatchStoreOptions {
	/** Omit it, or pass the ID of someone without a seat, to watch as a spectator. */
	userId?: string;
	matchId?: string | null;
	pollIntervalMs?: number | false;
	slowActingMs?: number;
	autoSwitchSeat?: boolean;
	onUserIdChange?: (userId: string) => void;
}

export interface MatchStore<
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
> extends ReadableStore<MatchStoreSnapshot<ViewOf<TGame>>> {
	readonly moves: BoundMoves<MovesOf<TGame>, ViewOf<TGame>>;
	checkMove: <K extends keyof MovesOf<TGame> & string>(
		moveName: K,
		...args: MoveArgs<MovesOf<TGame>[K]>
	) => MoveCheck;
	canMove: <K extends keyof MovesOf<TGame> & string>(
		moveName: K,
		...args: MoveArgs<MovesOf<TGame>[K]>
	) => boolean;
	undo: () => Promise<MoveResult>;
	forfeit: () => Promise<MoveResult>;
	refresh: () => Promise<void>;
	clearError: () => void;
	setScope: (matchId: string | null, userId?: string) => void;
	setOptions: (
		options: Partial<
			Pick<
				CreateMatchStoreOptions,
				'pollIntervalMs' | 'slowActingMs' | 'autoSwitchSeat' | 'onUserIdChange'
			>
		>,
	) => void;
}

/**
 * Framework-agnostic reactive match store handling initial fetch, realtime
 * subscription, monotonic `MatchFeed` versioning, optional recovery polling,
 * in-flight move lease & slow-action indicator, `CONFLICT` resync, and `canMove`.
 * `raceMoves` are sent at once, also while another action is in flight.
 */
export function createMatchStore<
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
>(
	bame: BameRuntime,
	game: TGame,
	options: CreateMatchStoreOptions,
): MatchStore<TGame> {
	type TView = ViewOf<TGame>;
	type TMoves = MovesOf<TGame>;

	let currentMatchId = options.matchId ?? null;
	let currentUserId = options.userId ?? '';
	let pollIntervalMs = options.pollIntervalMs || 0;
	let slowActingMs = options.slowActingMs ?? DEFAULT_SLOW_ACTING_MS;
	let autoSwitchSeat = options.autoSwitchSeat ?? false;
	let onUserIdChange = options.onUserIdChange;

	let view: MatchView<TView> | null = null;
	let loading = Boolean(currentMatchId);
	let acting = false;
	let slowActing = false;
	let error: string | null = null;
	let errorDetails: ErrorDetails | null = null;
	let connection: ConnectionState = currentMatchId
		? 'connecting'
		: 'disconnected';

	let disposed = false;
	let generation = 0;
	let activeFeed: MatchFeed<MatchView<TView>> | null = null;
	let unsubRealtime: Unsubscribe | null = null;
	let stopPolling: (() => void) | null = null;
	let fetchController: AbortController | null = null;
	let slowTimer: ReturnType<typeof setTimeout> | null = null;
	let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
	const leases = new Set<string>();

	/**
	 * Refetch once the match's deadline passes: that read makes the server act
	 * for the absent players. Retries while this device's clock runs ahead.
	 */
	const watchDeadline = (
		feed: MatchFeed<MatchView<TView>>,
		retryMs = DEADLINE_RETRY_MS,
	) => {
		clearTimeout(deadlineTimer);
		const deadline = view?.status === 'active' ? view.deadline : undefined;
		if (deadline === undefined) return;
		const remaining = deadline - Date.now();
		const isCurrent = () => activeFeed === feed && view?.deadline === deadline;
		deadlineTimer = setTimeout(
			async () => {
				if (remaining <= MAX_TIMER_MS) await feed.refetch().catch(() => {});
				if (isCurrent())
					watchDeadline(feed, Math.min(retryMs * 2, MAX_DEADLINE_RETRY_MS));
			},
			remaining > 0
				? Math.min(remaining + DEADLINE_MARGIN_MS, MAX_TIMER_MS)
				: retryMs,
		);
	};

	const clearSlowTimer = () => {
		if (slowTimer) {
			clearTimeout(slowTimer);
			slowTimer = null;
		}
		slowActing = false;
	};

	/** The seat this user plays: none for a spectator, or until the first view arrives. */
	const mySeat = (): string | undefined =>
		view && view.playerId !== null
			? seatOf(view, currentUserId)?.id
			: undefined;

	const buildSnapshot = (): MatchStoreSnapshot<TView> => {
		const turn = view?.turn ?? null;
		const status = view?.status ?? null;
		const seat = mySeat();
		const isMyTurn =
			status === 'active' &&
			seat !== undefined &&
			turn?.currentPlayerId === seat;
		const isWaitingForMe =
			status === 'active' &&
			seat !== undefined &&
			Boolean(
				turn?.waitingFor?.includes(seat) || turn?.currentPlayerId === seat,
			);
		return {
			matchId: currentMatchId,
			userId: currentUserId,
			view,
			state: view?.state ?? null,
			turn,
			status,
			result: view?.result,
			isMyTurn,
			isWaitingForMe,
			loading,
			acting,
			slowActing,
			error,
			errorDetails,
			connection,
		};
	};

	const emitter = createListenerSet(buildSnapshot);

	const clearSubscription = () => {
		unsubRealtime?.();
		unsubRealtime = null;
		stopPolling?.();
		stopPolling = null;
		fetchController?.abort();
		fetchController = null;
		clearSlowTimer();
		clearTimeout(deadlineTimer);
		leases.clear();
		activeFeed = null;
	};

	const bind = () => {
		clearSubscription();
		generation += 1;
		const gen = generation;

		view = null;
		acting = false;
		slowActing = false;
		error = null;
		errorDetails = null;
		loading = Boolean(currentMatchId);
		connection = currentMatchId ? 'connecting' : 'disconnected';
		emitter.emit();

		if (disposed || !currentMatchId) return;

		const targetMatchId = currentMatchId;
		const targetUserId = currentUserId;
		const isCurrent = () => !disposed && gen === generation;

		const feed = new MatchFeed<MatchView<TView>>({
			fetchLatest: async () => {
				fetchController?.abort();
				const controller = new AbortController();
				fetchController = controller;
				const latest = await withAbortSignal(
					bame,
					controller.signal,
				).matches.get<TView>(targetMatchId, targetUserId || null);
				if (!latest) throw new Error('Match not found');
				return { version: latest.version, view: latest };
			},
			onChange: (next) => {
				if (!isCurrent()) return;
				view = next;
				loading = false;
				watchDeadline(feed);
				emitter.emit();
			},
		});
		activeFeed = feed;

		const onFailure = (err: unknown) => {
			if (!isCurrent() || isAbortError(err)) return;
			const failure = toErrorFailure(err, 'Connection failed');
			error = failure.error;
			errorDetails = failure.errorDetails;
			loading = false;
			const code = (err as { code?: string })?.code;
			connection = [
				'401',
				'403',
				'404',
				'UNAUTHORIZED',
				'FORBIDDEN',
				'NOT_FOUND',
			].includes(code ?? '')
				? 'error'
				: 'reconnecting';
			emitter.emit();
		};

		unsubRealtime = bame.matches.subscribe<TView>(
			targetMatchId,
			targetUserId || null,
			(incoming, version) => {
				if (isCurrent()) feed.receive({ version, view: incoming });
			},
			{
				onReady: () => {
					if (!isCurrent()) return;
					connection = 'connected';
					error = null;
					errorDetails = null;
					emitter.emit();
					void feed.refetch().catch(onFailure);
				},
				onError: onFailure,
			},
		);

		void feed.refetch().catch(onFailure);

		if (pollIntervalMs > 0) {
			stopPolling = startPolling(
				pollIntervalMs,
				async () => {
					try {
						await feed.refetch();
					} catch (err) {
						if (isCurrent() && !view) onFailure(err);
					}
				},
				isCurrent,
			);
		}
	};

	const runMatchAction = async (
		action: (
			matchId: string,
			userId: string,
			expectedVersion: number | undefined,
		) => Promise<MoveResult>,
		fallbackError: string,
		lease = TURN_LEASE,
	): Promise<MoveResult> => {
		if (!currentMatchId) {
			const err: ErrorResult = {
				ok: false,
				error: 'Match is not active',
				code: 'MATCH_NOT_ACTIVE',
			};
			error = err.error;
			errorDetails = { code: 'MATCH_NOT_ACTIVE' };
			emitter.emit();
			return err;
		}
		if (view ? mySeat() === undefined : !currentUserId) {
			const err: ErrorResult = {
				ok: false,
				error: 'You are not a player in this match',
				code: 'NOT_A_PLAYER',
			};
			error = err.error;
			errorDetails = { code: 'NOT_A_PLAYER' };
			emitter.emit();
			return err;
		}
		if (leases.has(lease)) {
			return {
				ok: false,
				error: 'Action already in progress',
				code: 'ACTION_IN_PROGRESS',
			};
		}

		const gen = generation;
		const targetMatchId = currentMatchId;
		const targetUserId = currentUserId;
		const expectedVersion = view?.version;
		const isFirst = leases.size === 0;
		leases.add(lease);
		acting = true;
		error = null;
		errorDetails = null;
		if (isFirst) clearSlowTimer();
		if (isFirst && slowActingMs >= 0) {
			slowTimer = setTimeout(() => {
				if (!disposed && gen === generation && acting) {
					slowActing = true;
					emitter.emit();
				}
			}, slowActingMs);
		}
		emitter.emit();

		let pendingSeatSwitch: string | undefined;
		try {
			const res = await action(targetMatchId, targetUserId, expectedVersion);
			if (disposed || currentMatchId !== targetMatchId) {
				return {
					ok: false,
					error: 'Match changed before action completed',
					code: 'STALE_MATCH',
				};
			}
			if (gen === generation) {
				if (!res.ok) {
					error = res.error;
					errorDetails = getErrorDetails(res) ?? null;
					if (res.code === 'CONFLICT') {
						void activeFeed?.refetch().catch(() => {});
					}
					emitter.emit();
				} else if ('view' in res && res.view) {
					const nextView = res.view as MatchView<TView>;
					activeFeed?.receive({ version: nextView.version, view: nextView });
					if (
						autoSwitchSeat &&
						nextView.status === 'active' &&
						nextView.turn.currentPlayerId
					) {
						const next = controllerOf(nextView, nextView.turn.currentPlayerId);
						if (next !== currentUserId) pendingSeatSwitch = next;
					}
				}
			}
			return res;
		} catch (err) {
			if (disposed || currentMatchId !== targetMatchId) {
				return {
					ok: false,
					error: 'Match changed before action completed',
					code: 'STALE_MATCH',
				};
			}
			if (gen === generation) {
				const failure = toErrorFailure(err, fallbackError);
				error = failure.error;
				errorDetails = failure.errorDetails;
				emitter.emit();
				return {
					ok: false,
					error: failure.error,
					...(failure.errorDetails ? { code: failure.errorDetails.code } : {}),
				};
			}
			const failure = toErrorFailure(err, fallbackError);
			return {
				ok: false,
				error: failure.error,
				...(failure.errorDetails ? { code: failure.errorDetails.code } : {}),
			};
		} finally {
			if (!disposed && gen === generation) {
				leases.delete(lease);
				acting = leases.size > 0;
				if (!acting) clearSlowTimer();
				emitter.emit();
			}
			if (pendingSeatSwitch && !disposed) {
				onUserIdChange?.(pendingSeatSwitch);
			}
		}
	};

	const moves = new Proxy(
		{},
		{
			get: (_target, prop) => {
				if (typeof prop !== 'string') return undefined;
				return (...args: unknown[]) =>
					runMatchAction(
						(matchId, userId, expectedVersion) =>
							bame.matches.move({
								userId,
								matchId,
								move: prop,
								args,
								// The two go together; before the first view loads there is no version yet.
								...(expectedVersion === undefined
									? {}
									: { expectedVersion, requestId: randomUuid() }),
							}),
						`Move "${prop}" failed`,
						isRaceMove(game.turn as TurnOptions<string> | undefined, prop)
							? raceLease(prop, args)
							: TURN_LEASE,
					);
			},
		},
	) as BoundMoves<TMoves, TView>;

	const checkMove = <K extends keyof TMoves & string>(
		moveName: K,
		...args: MoveArgs<TMoves[K]>
	): MoveCheck => {
		const seat = mySeat();
		if (
			!view ||
			view.status !== 'active' ||
			seat === undefined ||
			view.turn.eliminated?.includes(seat) ||
			!Object.hasOwn(game.moves, moveName)
		) {
			return 'denied';
		}
		if (
			!isTurnAllowed(game.turn as TurnOptions<string> | undefined, moveName, {
				state: view.state,
				playerId: seat,
				turn: view.turn,
			})
		) {
			return 'denied';
		}
		if (game.checkMove) {
			return game.checkMove(structuredClone(rulesView(view)), moveName, args);
		}
		if (!game.view) {
			return checkCanMove(
				game,
				view as unknown as MatchView<StateOf<TGame>>,
				seat,
				moveName,
				...args,
			)
				? 'allowed'
				: 'denied';
		}
		return 'unknown';
	};

	const canMove = <K extends keyof TMoves & string>(
		moveName: K,
		...args: MoveArgs<TMoves[K]>
	): boolean => checkMove(moveName, ...args) !== 'denied';

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		moves,
		canMove,
		checkMove,
		undo: () =>
			runMatchAction(
				(matchId, userId) => bame.matches.undo({ userId, matchId }),
				'Undo failed',
			),
		forfeit: () =>
			runMatchAction(
				(matchId, userId) => bame.matches.forfeit({ userId, matchId }),
				'Forfeit failed',
			),
		refresh: async () => {
			if (activeFeed) await activeFeed.refetch();
		},
		clearError() {
			if (!error && !errorDetails) return;
			error = null;
			errorDetails = null;
			emitter.emit();
		},
		setScope(matchId: string | null, userId?: string) {
			const nextUser = userId ?? currentUserId;
			if (matchId === currentMatchId && nextUser === currentUserId) return;
			currentMatchId = matchId;
			currentUserId = nextUser;
			bind();
		},
		setOptions(
			nextOptions: Partial<
				Pick<
					CreateMatchStoreOptions,
					| 'pollIntervalMs'
					| 'slowActingMs'
					| 'autoSwitchSeat'
					| 'onUserIdChange'
				>
			>,
		) {
			if (nextOptions.slowActingMs !== undefined) {
				slowActingMs = nextOptions.slowActingMs;
			}
			if (nextOptions.autoSwitchSeat !== undefined) {
				autoSwitchSeat = nextOptions.autoSwitchSeat;
			}
			if ('onUserIdChange' in nextOptions) {
				onUserIdChange = nextOptions.onUserIdChange;
			}
			if (
				nextOptions.pollIntervalMs !== undefined &&
				(nextOptions.pollIntervalMs || 0) !== pollIntervalMs
			) {
				pollIntervalMs = nextOptions.pollIntervalMs || 0;
				bind();
			}
		},
		destroy() {
			disposed = true;
			clearSubscription();
			emitter.clear();
		},
	};
}

export interface CreateLocalMatchStoreOptions<TConfig = unknown> {
	userId: string;
	players?: readonly string[];
	config?: TConfig;
	/** Match seed for every start and restart (default: random). For tests and fixed setups. */
	seed?: string;
	autoStart?: boolean;
	autoSwitchSeat?: boolean;
	pollIntervalMs?: number | false;
	slowActingMs?: number;
	onUserIdChange?: (userId: string) => void;
}

export interface LocalMatchStoreSnapshot<TView = unknown>
	extends MatchStoreSnapshot<TView> {
	starting: boolean;
}

export interface LocalMatchStore<
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
> extends ReadableStore<LocalMatchStoreSnapshot<ViewOf<TGame>>> {
	readonly moves: BoundMoves<MovesOf<TGame>, ViewOf<TGame>>;
	canMove: MatchStore<TGame>['canMove'];
	checkMove: MatchStore<TGame>['checkMove'];
	undo: MatchStore<TGame>['undo'];
	forfeit: MatchStore<TGame>['forfeit'];
	refresh: MatchStore<TGame>['refresh'];
	clearError: MatchStore<TGame>['clearError'];
	startMatch: () => Promise<MatchView<ViewOf<TGame>> | null>;
	restart: () => Promise<MatchView<ViewOf<TGame>> | null>;
	setUserId: (userId: string) => void;
}

/**
 * Turnkey local match store for singleplayer and hotseat multiplayer games.
 */
export function createLocalMatchStore<
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
	TConfig = unknown,
>(
	bame: BameRuntime,
	game: TGame,
	options: CreateLocalMatchStoreOptions<TConfig>,
): LocalMatchStore<TGame> {
	const players = options.players?.length
		? [...options.players]
		: [options.userId];
	const autoSwitchSeat = options.autoSwitchSeat ?? players.length > 1;
	let activeUserId = options.userId;
	let starting = false;
	let startPromise: Promise<MatchView<ViewOf<TGame>> | null> | null = null;
	let startError: string | null = null;
	let startErrorDetails: ErrorDetails | null = null;
	let disposed = false;

	const matchStore = createMatchStore(bame, game, {
		userId: activeUserId,
		matchId: null,
		pollIntervalMs: options.pollIntervalMs,
		slowActingMs: options.slowActingMs,
		autoSwitchSeat,
		onUserIdChange: (next) => {
			if (disposed) return;
			activeUserId = next;
			options.onUserIdChange?.(next);
			matchStore.setScope(matchStore.getSnapshot().matchId, next);
		},
	});

	const buildSnapshot = (): LocalMatchStoreSnapshot<ViewOf<TGame>> => {
		const inner = matchStore.getSnapshot();
		return {
			...inner,
			loading: starting || inner.loading,
			error: startError ?? inner.error,
			errorDetails: startErrorDetails ?? inner.errorDetails,
			starting,
		};
	};

	const emitter = createListenerSet(buildSnapshot);

	const unsubInner = matchStore.subscribe(() => {
		emitter.emit();
	});

	const startMatch = async (): Promise<MatchView<ViewOf<TGame>> | null> => {
		if (startPromise) return startPromise;
		starting = true;
		startError = null;
		startErrorDetails = null;
		emitter.emit();

		startPromise = (async () => {
			try {
				const started = (await startLobbyMatch(bame.lobbies, {
					game: game.name,
					players,
					config: options.config,
					seed: options.seed,
				})) as MatchView<ViewOf<TGame>>;
				if (!disposed) {
					const seat = autoSwitchSeat
						? started.turn.currentPlayerId
						: activeUserId;
					activeUserId = seat;
					if (autoSwitchSeat) options.onUserIdChange?.(seat);
					matchStore.setScope(started.id, seat);
				}
				return started;
			} catch (err) {
				if (!disposed) {
					const failure = toErrorFailure(err, 'Failed to start local match');
					startError = failure.error;
					startErrorDetails = failure.errorDetails;
				}
				return null;
			} finally {
				starting = false;
				startPromise = null;
				if (!disposed) emitter.emit();
			}
		})();

		return startPromise;
	};

	if (options.autoStart ?? true) {
		void startMatch();
	}

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		moves: matchStore.moves,
		canMove: matchStore.canMove,
		checkMove: matchStore.checkMove,
		undo: matchStore.undo,
		forfeit: matchStore.forfeit,
		refresh: matchStore.refresh,
		clearError() {
			startError = null;
			startErrorDetails = null;
			matchStore.clearError();
			emitter.emit();
		},
		startMatch,
		restart: startMatch,
		setUserId(userId: string) {
			activeUserId = userId;
			matchStore.setScope(matchStore.getSnapshot().matchId, userId);
		},
		destroy() {
			disposed = true;
			unsubInner();
			matchStore.destroy();
			emitter.clear();
		},
	};
}

export interface MatchesListSnapshot {
	matches: MatchView[];
	loading: boolean;
	error: string | null;
	errorDetails: ErrorDetails | null;
}

export interface MatchesListStore extends ReadableStore<MatchesListSnapshot> {
	refresh(): Promise<void>;
	updateFilter(filter?: ListMatchesFilter): void;
}

/** Reactive matches directory store with abortable fetches and filter updates. */
export function createMatchesListStore(
	bame: BameRuntime,
	initialFilter?: ListMatchesFilter,
): MatchesListStore {
	let currentFilter = initialFilter;
	let matches: MatchView[] = [];
	let loading = true;
	let error: string | null = null;
	let errorDetails: ErrorDetails | null = null;
	let disposed = false;
	let generation = 0;
	let controller: AbortController | null = null;

	const buildSnapshot = (): MatchesListSnapshot => ({
		matches,
		loading,
		error,
		errorDetails,
	});
	const emitter = createListenerSet(buildSnapshot);

	const refresh = async (): Promise<void> => {
		if (disposed) return;
		controller?.abort();
		const nextController = new AbortController();
		controller = nextController;
		generation += 1;
		const gen = generation;
		loading = true;
		emitter.emit();
		try {
			const list = await withAbortSignal(
				bame,
				nextController.signal,
			).matches.list(currentFilter);
			if (disposed || gen !== generation || nextController.signal.aborted) {
				return;
			}
			matches = list;
			error = null;
			errorDetails = null;
		} catch (err) {
			if (
				disposed ||
				gen !== generation ||
				nextController.signal.aborted ||
				isAbortError(err)
			) {
				return;
			}
			const failure = toErrorFailure(err, 'Failed to list matches');
			error = failure.error;
			errorDetails = failure.errorDetails;
		} finally {
			if (!disposed && gen === generation && !nextController.signal.aborted) {
				loading = false;
				emitter.emit();
			}
		}
	};

	void refresh();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		refresh,
		updateFilter(filter?: ListMatchesFilter) {
			if (JSON.stringify(filter) === JSON.stringify(currentFilter)) return;
			currentFilter = filter;
			void refresh();
		},
		destroy() {
			disposed = true;
			controller?.abort();
			controller = null;
			emitter.clear();
		},
	};
}

export type MoveActionResult = { ok: true } | ErrorResult;

export interface MoveActionSnapshot {
	pending: boolean;
	slowPending: boolean;
	error: string | null;
	errorDetails: ErrorDetails | null;
}

export interface MoveActionStoreOptions {
	slowPendingMs?: number;
}

export interface MoveActionStore extends ReadableStore<MoveActionSnapshot> {
	run(action: () => Promise<MoveActionResult>): Promise<boolean>;
	clearError(): void;
	setScope(scope: string): void;
}

/**
 * Scope-guarded async move runner preventing late responses from clobbering
 * newer interaction scopes while exposing pending, slowPending, and error state.
 */
export function createMoveActionStore(
	initialScope = 'default',
	options: MoveActionStoreOptions = {},
): MoveActionStore {
	const slowPendingMs = options.slowPendingMs ?? DEFAULT_SLOW_ACTING_MS;
	let currentScope = initialScope;
	let generation = 0;
	let pending = false;
	let slowPending = false;
	let error: string | null = null;
	let errorDetails: ErrorDetails | null = null;
	let disposed = false;
	let slowTimer: ReturnType<typeof setTimeout> | null = null;

	const clearTimer = () => {
		if (slowTimer) {
			clearTimeout(slowTimer);
			slowTimer = null;
		}
		slowPending = false;
	};

	const buildSnapshot = (): MoveActionSnapshot => ({
		pending,
		slowPending,
		error,
		errorDetails,
	});
	const emitter = createListenerSet(buildSnapshot);

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,

		async run(action: () => Promise<MoveActionResult>): Promise<boolean> {
			if (disposed || pending) return false;
			const runGeneration = generation;
			clearTimer();
			pending = true;
			error = null;
			errorDetails = null;
			if (slowPendingMs >= 0) {
				slowTimer = setTimeout(() => {
					if (!disposed && generation === runGeneration && pending) {
						slowPending = true;
						emitter.emit();
					}
				}, slowPendingMs);
			}
			emitter.emit();

			try {
				const result = await action();
				if (disposed || generation !== runGeneration) {
					return false;
				}
				clearTimer();
				pending = false;
				if (result.ok) {
					error = null;
					errorDetails = null;
					emitter.emit();
					return true;
				}
				error = result.error;
				errorDetails = getErrorDetails(result) ?? null;
				emitter.emit();
				return false;
			} catch (err) {
				if (disposed || generation !== runGeneration) {
					return false;
				}
				clearTimer();
				pending = false;
				const failure = toErrorFailure(err, 'Action failed');
				error = failure.error;
				errorDetails = failure.errorDetails;
				emitter.emit();
				return false;
			}
		},

		clearError() {
			if (!error && !errorDetails) return;
			error = null;
			errorDetails = null;
			emitter.emit();
		},

		setScope(scope: string) {
			if (scope === currentScope) return;
			currentScope = scope;
			generation += 1;
			clearTimer();
			pending = false;
			error = null;
			errorDetails = null;
			emitter.emit();
		},

		destroy() {
			disposed = true;
			generation += 1;
			clearTimer();
			emitter.clear();
		},
	};
}

export interface MatchResultSummary {
	/** `'loss'`: everybody lost (e.g. a co-op defeat). */
	outcome: 'win' | 'draw' | 'loss';
	/** The only winner; `null` when nobody or several players won. */
	winner: string | null;
	/** Everyone who won. */
	winners: string[];
	result?: GameResult;
}

/**
 * Derive normalized match outcome details when `status === 'finished'`. For
 * how it went for one player, use `playerOutcome` from `@bame/core`.
 */
export function resolveMatchResult(
	status: MatchStatus | null,
	result?: GameResult,
): MatchResultSummary | null {
	if (status !== 'finished') return null;
	const winners = result ? resultWinners(result) : [];
	return {
		outcome: winners.length > 0 ? 'win' : result?.winners ? 'loss' : 'draw',
		winner: winners.length === 1 ? winners[0] : null,
		winners,
		result,
	};
}
