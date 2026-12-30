import {
	awaitingPlayers,
	type BameRuntime,
	controllerOf,
	type PlayerRef,
	type TurnState,
} from '@bame/core';
import { createListenerSet, type ReadableStore } from './internal.js';

export interface SessionSeat<TProfile = unknown> {
	id: string;
	username: string;
	isAi?: boolean;
	avatar?: number;
	botProfile?: TProfile;
}

/**
 * Derive player ID lists, AI membership sets, avatars, and bot profiles
 * from a mixed human+bot seat roster.
 */
export function deriveSessionRoster<
	TSeat extends SessionSeat<TProfile>,
	TProfile = unknown,
>(seats: readonly TSeat[]) {
	const playerIds = seats.map((seat) => seat.username);
	const humanIds = seats
		.filter((seat) => !seat.isAi)
		.map((seat) => seat.username);
	const aiPlayers = new Set(
		seats.filter((seat) => seat.isAi).map((seat) => seat.username),
	);
	const avatars = Object.fromEntries(
		seats.map((seat) => [seat.username, seat.avatar]),
	) as Record<string, number | undefined>;
	const botProfiles = Object.fromEntries(
		seats
			.filter((seat): seat is TSeat & { botProfile: TProfile } =>
				Boolean(seat.isAi && seat.botProfile !== undefined),
			)
			.map((seat) => [seat.username, seat.botProfile]),
	) as Record<string, TProfile>;

	return {
		seats,
		playerIds,
		humanIds,
		aiPlayers,
		avatars,
		botProfiles,
	};
}

/**
 * Determine which AI player (if any) should act next. Checks out-of-turn
 * `turn.waitingFor` interrupts before falling back to `turn.currentPlayerId`.
 * Pass the view's `players` to follow seats that were handed over: the result
 * is then the bot in control, as in `aiPlayers`.
 */
export function resolveBotActor(
	turn: Pick<TurnState, 'currentPlayerId' | 'waitingFor'> | null | undefined,
	aiPlayers: ReadonlySet<string>,
	players: PlayerRef[] = [],
): string | undefined {
	if (!turn || aiPlayers.size === 0) return undefined;
	return awaitingPlayers(turn)
		.map((playerId) => controllerOf({ players }, playerId))
		.find((userId) => aiPlayers.has(userId));
}

export interface BotTurnContext<TView, TProfile = unknown> {
	matchId: string;
	actor: string;
	state: TView;
	turn: TurnState | null;
	bame: BameRuntime;
	profile?: TProfile;
	/** The options' `resetKey` when the step was scheduled. */
	resetKey: unknown;
}

export interface BotTurnOptions<TView, TProfile = unknown> {
	matchId: string | null;
	state: TView | null;
	turn?: TurnState | null;
	aiPlayers?: ReadonlySet<string>;
	/** The view's `players`, so bots play the seats handed to them. */
	players?: PlayerRef[];
	/** Explicit actor ID; defaults to `resolveBotActor(turn, aiPlayers, players)`. */
	actor?: string;
	enabled: boolean;
	/** Base think delay in ms or resolver callback (default `400`). */
	delayMs?:
		| number
		| ((ctx: {
				actor: string;
				state: TView;
				turn: TurnState | null;
		  }) => number);
	/** Speed multiplier applied to numeric/resolved delays (default `1`). */
	speedMultiplier?: number;
	profiles?: Readonly<Record<string, TProfile>>;
	bame: BameRuntime;
	runStep: (ctx: BotTurnContext<TView, TProfile>) => Promise<void>;
	onError?: (error: unknown) => void;
	/** Additional dependency values that should reschedule the pending bot turn. */
	deps?: readonly unknown[];
	/**
	 * Change it whenever the match is replaced in place (undo to an earlier
	 * turn, a devtools fork, import or scenario): the pending step is
	 * rescheduled and `runStep` receives the new value. Pass it to the step's
	 * loop guard (`@bame/bot` `runBotStep({ generation: resetKey })`) so the
	 * bot doesn't skip moves it already made from the same state.
	 */
	resetKey?: unknown;
}

export interface BotTurnSnapshot {
	running: boolean;
	error: unknown;
}

export interface BotTurnController<TView, TProfile = unknown>
	extends ReadableStore<BotTurnSnapshot> {
	clearError(): void;
	update(options: BotTurnOptions<TView, TProfile>): void;
}

function depsEqual(
	a: readonly unknown[] | undefined,
	b: readonly unknown[] | undefined,
): boolean {
	if (a === b) return true;
	if (!a || !b || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (!Object.is(a[i], b[i])) return false;
	}
	return true;
}

/**
 * Schedule and serialize AI decisions for both active turns and out-of-turn
 * `waitingFor` prompts.
 */
export function createBotTurnController<TView, TProfile = unknown>(
	initialOptions: BotTurnOptions<TView, TProfile>,
): BotTurnController<TView, TProfile> {
	let options = initialOptions;
	let running = false;
	let disposed = false;
	let inFlight: Promise<void> | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let cancelPending: (() => void) | undefined;

	const resolveActor = (opts: BotTurnOptions<TView, TProfile>) =>
		opts.actor ??
		(opts.aiPlayers
			? resolveBotActor(opts.turn ?? null, opts.aiPlayers, opts.players)
			: undefined);

	const getScope = (opts: BotTurnOptions<TView, TProfile>) =>
		`${opts.matchId ?? ''}:${String(opts.enabled)}:${resolveActor(opts) ?? ''}`;

	const turnSignature = (turn: TurnState | null | undefined) =>
		turn
			? `${turn.number}:${turn.currentPlayerId}:${turn.movesMade ?? 0}:${turn.waitingFor?.join(',') ?? ''}:${turn.eliminated?.join(',') ?? ''}`
			: '';

	let errorState: { scope: string; value: unknown } = {
		scope: getScope(initialOptions),
		value: null,
	};

	const getSnapshot = (): BotTurnSnapshot => {
		const scope = getScope(options);
		return {
			running,
			error: errorState.scope === scope ? errorState.value : null,
		};
	};
	const emitter = createListenerSet(getSnapshot);

	const schedule = () => {
		cancelPending?.();
		cancelPending = undefined;
		clearTimeout(timer);

		const actor = resolveActor(options);
		const turn = options.turn ?? null;
		const profile =
			actor && options.profiles ? options.profiles[actor] : undefined;
		const speedMultiplier = options.speedMultiplier ?? 1;
		const matchId = options.matchId;
		const state = options.state;
		const bame = options.bame;
		const resetKey = options.resetKey;

		if (disposed || !options.enabled || !matchId || !actor || !state || !bame) {
			if (running) {
				running = false;
				emitter.emit();
			}
			return;
		}

		let stepDisposed = false;
		const rawDelay =
			typeof options.delayMs === 'function'
				? options.delayMs({ actor, state, turn })
				: (options.delayMs ?? 400);
		const delay = Math.max(0, Math.round(rawDelay * speedMultiplier));

		timer = setTimeout(async () => {
			if (inFlight) {
				try {
					await inFlight;
				} catch {
					// Previous step failure already handled by its own try/catch.
				}
			}
			if (disposed || stepDisposed) return;

			const scope = getScope(options);
			const task = options.runStep({
				matchId,
				actor,
				state,
				turn,
				bame,
				profile,
				resetKey,
			});
			inFlight = task;
			running = true;
			emitter.emit();

			try {
				await task;
				if (!disposed && !stepDisposed) {
					errorState = { scope, value: null };
				}
			} catch (failure) {
				if (!disposed && !stepDisposed) {
					errorState = { scope, value: failure };
					options.onError?.(failure);
				}
			} finally {
				if (inFlight === task) {
					inFlight = null;
					if (!disposed) {
						running = false;
						emitter.emit();
					}
				}
			}
		}, delay);

		cancelPending = () => {
			stepDisposed = true;
			clearTimeout(timer);
		};
	};

	schedule();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		clearError() {
			errorState = { scope: getScope(options), value: null };
			emitter.emit();
		},
		update(next: BotTurnOptions<TView, TProfile>) {
			const prev = options;
			const prevActor = resolveActor(prev);
			const nextActor = resolveActor(next);
			const prevProfile =
				prevActor && prev.profiles ? prev.profiles[prevActor] : undefined;
			const nextProfile =
				nextActor && next.profiles ? next.profiles[nextActor] : undefined;
			const prevDelay =
				typeof prev.delayMs === 'number' ? prev.delayMs : undefined;
			const nextDelay =
				typeof next.delayMs === 'number' ? next.delayMs : undefined;

			const shouldReschedule =
				prev.matchId !== next.matchId ||
				prev.enabled !== next.enabled ||
				prevActor !== nextActor ||
				prev.state !== next.state ||
				turnSignature(prev.turn) !== turnSignature(next.turn) ||
				(prev.speedMultiplier ?? 1) !== (next.speedMultiplier ?? 1) ||
				prevDelay !== nextDelay ||
				prevProfile !== nextProfile ||
				prev.bame !== next.bame ||
				!depsEqual(prev.deps, next.deps) ||
				!Object.is(prev.resetKey, next.resetKey);

			options = next;
			if (shouldReschedule) schedule();
		},
		destroy() {
			disposed = true;
			cancelPending?.();
			emitter.clear();
		},
	};
}

export interface LocalSessionOptions<TSeat extends { id: string }> {
	initialSeats: TSeat[] | (() => TSeat[]);
	initialActiveSeat: string;
	maxPlayers?: number;
}

export interface LocalSessionSnapshot<TSeat extends { id: string }> {
	screen: 'lobby' | 'game';
	seats: TSeat[];
	activeSeat: string;
}

export interface LocalSessionStore<TSeat extends { id: string }>
	extends ReadableStore<LocalSessionSnapshot<TSeat>> {
	setScreen(screen: 'lobby' | 'game'): void;
	setSeats(seats: TSeat[] | ((current: TSeat[]) => TSeat[])): void;
	setActiveSeat(seatId: string): void;
	startGame(nextActiveSeat?: string): void;
	leaveToLobby(): void;
	addSeat(createSeat: (current: readonly TSeat[]) => TSeat | null): void;
	removeSeat(id: string): void;
	updateSeat(id: string, patch: Partial<TSeat>): void;
}

/**
 * Manage screen navigation, active hot-seat control, and seat edits for a
 * local lobby-to-match session.
 */
export function createLocalSessionStore<TSeat extends { id: string }>(
	options: LocalSessionOptions<TSeat>,
): LocalSessionStore<TSeat> {
	let screen: 'lobby' | 'game' = 'lobby';
	let seats: TSeat[] =
		typeof options.initialSeats === 'function'
			? options.initialSeats()
			: [...options.initialSeats];
	let activeSeat = options.initialActiveSeat;

	const getSnapshot = (): LocalSessionSnapshot<TSeat> => ({
		screen,
		seats,
		activeSeat,
	});
	const emitter = createListenerSet(getSnapshot);

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		setScreen(next) {
			screen = next;
			emitter.emit();
		},
		setSeats(updater) {
			seats = typeof updater === 'function' ? updater(seats) : updater;
			emitter.emit();
		},
		setActiveSeat(seatId) {
			activeSeat = seatId;
			emitter.emit();
		},
		startGame(nextActiveSeat = options.initialActiveSeat) {
			activeSeat = nextActiveSeat;
			screen = 'game';
			emitter.emit();
		},
		leaveToLobby() {
			screen = 'lobby';
			emitter.emit();
		},
		addSeat(createSeat) {
			if (
				options.maxPlayers !== undefined &&
				seats.length >= options.maxPlayers
			) {
				return;
			}
			const created = createSeat(seats);
			if (created) {
				seats = [...seats, created];
				emitter.emit();
			}
		},
		removeSeat(id) {
			seats = seats.filter((seat) => seat.id !== id);
			emitter.emit();
		},
		updateSeat(id, patch) {
			seats = seats.map((seat) =>
				seat.id === id ? { ...seat, ...patch } : seat,
			);
			emitter.emit();
		},
		destroy() {
			emitter.clear();
		},
	};
}

export interface ResponseWindowOptions {
	key: string | undefined;
	active: boolean;
	durationMs: number;
	autoStart?: boolean;
	onTimeout?: (key: string) => void;
}

export interface ResponseWindowSnapshot {
	deadline: number | undefined;
	remainingMs: number | undefined;
	expired: boolean;
	ready: boolean;
}

export interface ResponseWindowStore
	extends ReadableStore<ResponseWindowSnapshot> {
	arm(targetKey: string): void;
	update(options: ResponseWindowOptions): void;
}

/**
 * Track a deadline-bounded interrupt/reaction window (`waitFor`), preventing
 * AFK stalls in timed trade responses and auctions. Client-side only: use the
 * game's `turnTimeout` for limits the server enforces.
 */
export function createResponseWindowStore(
	initialOptions: ResponseWindowOptions,
): ResponseWindowStore {
	let options = { ...initialOptions };
	let windowState: { key: string; deadline: number } | undefined;
	let now = Date.now();
	let timedOutKey: string | undefined;
	let disposed = false;
	let tick: ReturnType<typeof setInterval> | undefined;
	let timeout: ReturnType<typeof setTimeout> | undefined;

	const getActiveDeadline = () =>
		options.active && options.key && windowState?.key === options.key
			? windowState.deadline
			: undefined;

	const getSnapshot = (): ResponseWindowSnapshot => {
		const deadline = getActiveDeadline();
		const remainingMs =
			deadline !== undefined ? Math.max(0, deadline - now) : undefined;
		const expired = deadline !== undefined && remainingMs === 0;
		const ready = !options.active || !options.key || deadline !== undefined;
		return { deadline, remainingMs, expired, ready };
	};
	const emitter = createListenerSet(getSnapshot);

	const clearTimers = () => {
		clearInterval(tick);
		clearTimeout(timeout);
		tick = undefined;
		timeout = undefined;
	};

	const scheduleTimers = () => {
		clearTimers();
		const deadline = getActiveDeadline();
		const key = options.key;
		if (disposed || deadline === undefined || !key) return;

		const delay = Math.max(0, deadline - Date.now());
		if (delay === 0) {
			now = Date.now();
			emitter.emit();
			if (timedOutKey !== key) {
				timedOutKey = key;
				options.onTimeout?.(key);
			}
			return;
		}
		tick = setInterval(() => {
			if (disposed) return;
			now = Date.now();
			emitter.emit();
		}, 250);
		timeout = setTimeout(() => {
			if (disposed) return;
			// Timers may fire a millisecond early by the wall clock; the deadline
			// is reached either way (otherwise `expired` would never turn true).
			now = Math.max(Date.now(), deadline);
			clearTimers();
			emitter.emit();
			if (timedOutKey !== key) {
				timedOutKey = key;
				options.onTimeout?.(key);
			}
		}, delay);
	};

	const arm = (targetKey: string) => {
		if (!options.active || !options.key || targetKey !== options.key) return;
		if (windowState?.key === targetKey) return;
		windowState = {
			key: targetKey,
			deadline: Date.now() + Math.max(0, options.durationMs),
		};
		now = Date.now();
		scheduleTimers();
		emitter.emit();
	};

	if ((options.autoStart ?? true) && options.active && options.key) {
		arm(options.key);
	}

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		arm,
		update(next: ResponseWindowOptions) {
			const prevDeadline = getActiveDeadline();
			const prevKey = options.key;
			options = { ...next };
			if ((next.autoStart ?? true) && next.active && next.key) {
				arm(next.key);
			}
			const nextDeadline = getActiveDeadline();
			if (prevDeadline !== nextDeadline || prevKey !== next.key) {
				scheduleTimers();
				emitter.emit();
			}
		},
		destroy() {
			disposed = true;
			clearTimers();
			emitter.clear();
		},
	};
}

export interface PassAndPlayOptions {
	/** Active turn's player ID (`turn?.currentPlayerId`). */
	currentPlayerId?: string | null;
	/** Whether the privacy guard is active (default: `true`). */
	enabled?: boolean;
}

export interface PassAndPlaySnapshot {
	isHidden: boolean;
	playerId: string | null;
}

export interface PassAndPlayStore extends ReadableStore<PassAndPlaySnapshot> {
	reveal(): void;
	update(options: PassAndPlayOptions): void;
}

/**
 * Headless state store for hotseat pass-and-play turn privacy screens.
 */
export function createPassAndPlayStore(
	initialOptions: PassAndPlayOptions = {},
): PassAndPlayStore {
	let currentPlayerId = initialOptions.currentPlayerId ?? null;
	let enabled = initialOptions.enabled ?? true;
	let revealedPlayerId: string | null = currentPlayerId;

	const emitter = createListenerSet<PassAndPlaySnapshot>(() => ({
		isHidden:
			enabled &&
			Boolean(currentPlayerId) &&
			revealedPlayerId !== null &&
			revealedPlayerId !== currentPlayerId,
		playerId: currentPlayerId,
	}));

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		reveal() {
			if (!currentPlayerId || revealedPlayerId === currentPlayerId) return;
			revealedPlayerId = currentPlayerId;
			emitter.emit();
		},
		update(next: PassAndPlayOptions) {
			const nextPlayerId = next.currentPlayerId ?? null;
			const nextEnabled = next.enabled ?? true;
			if (nextPlayerId && revealedPlayerId === null) {
				revealedPlayerId = nextPlayerId;
			}
			if (nextPlayerId === currentPlayerId && nextEnabled === enabled) return;
			currentPlayerId = nextPlayerId;
			enabled = nextEnabled;
			emitter.emit();
		},
		destroy() {
			emitter.clear();
		},
	};
}
