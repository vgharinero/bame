import {
	type BameRuntime,
	type CreateLobbyInput,
	type ErrorDetails,
	type Game,
	getErrorDetails,
	type Lobby,
	type Match,
	type MatchView,
	type Unsubscribe,
} from '@bame/core';
import {
	createListenerSet,
	isAbortError,
	type ReadableStore,
	toErrorFailure,
	withAbortSignal,
} from './internal.js';

const DEFAULT_LOBBY_STORAGE_KEY = 'bame:onlineLobby';

const RESUME_TERMINAL_CODES = new Set([
	'FORBIDDEN',
	'LOBBY_CLOSED',
	'LOBBY_NOT_FOUND',
	'NOT_A_MEMBER',
	'NOT_FOUND',
	'UNAUTHORIZED',
]);

function resolveStorage(getStorage?: () => Storage): Storage | null {
	try {
		if (getStorage) return getStorage();
		return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
	} catch {
		return null;
	}
}

/** Read the saved online lobby id from browser storage (defaults to `sessionStorage`). */
export function readStoredLobbyId(
	storageKey = DEFAULT_LOBBY_STORAGE_KEY,
	getStorage?: () => Storage,
): string | null {
	try {
		return resolveStorage(getStorage)?.getItem(storageKey) ?? null;
	} catch {
		return null;
	}
}

/** Persist the active online lobby id to browser storage (defaults to `sessionStorage`). */
export function writeStoredLobbyId(
	lobbyId: string,
	storageKey = DEFAULT_LOBBY_STORAGE_KEY,
	getStorage?: () => Storage,
): void {
	try {
		resolveStorage(getStorage)?.setItem(storageKey, lobbyId);
	} catch {
		// Ignore storage access errors (private mode / SSR).
	}
}

/** Remove the saved online lobby id from browser storage (defaults to `sessionStorage`). */
export function clearStoredLobbyId(
	storageKey = DEFAULT_LOBBY_STORAGE_KEY,
	getStorage?: () => Storage,
): void {
	try {
		resolveStorage(getStorage)?.removeItem(storageKey);
	} catch {
		// Ignore storage access errors.
	}
}

/**
 * Fetch an existing lobby and verify that `userId` is still an active member of
 * a non-closed lobby. Returns `null` for expected closure/membership errors.
 */
export async function resumeLobby<TConfig = unknown>(
	bame: BameRuntime,
	lobbyId: string,
	userId: string,
	signal?: AbortSignal,
): Promise<Lobby<TConfig> | null> {
	try {
		const runtime = withAbortSignal(bame, signal);
		const lobby = (await runtime.lobbies.get<TConfig>(
			lobbyId,
			userId,
		)) as Lobby<TConfig> | null;
		if (!lobby || lobby.status === 'closed') return null;
		if (!lobby.members.some((m) => m.userId === userId)) return null;
		return lobby;
	} catch (err) {
		const code = getErrorDetails(err)?.code;
		if (code && RESUME_TERMINAL_CODES.has(code)) {
			return null;
		}
		throw err;
	}
}

export interface LobbyStoreSnapshot<TConfig = unknown> {
	lobby: Lobby<TConfig> | null;
	lobbyId: string | null;
	matchId: string | null;
	isHost: boolean;
	isReady: boolean;
	canStart: boolean;
	loading: boolean;
	acting: boolean;
	error: string | null;
	errorDetails: ErrorDetails | null;
}

export interface CreateLobbyStoreOptions<TConfig = unknown> {
	userId: string;
	lobbyId?: string | null;
	initialLobby?: Lobby<TConfig> | null;
	subscribe?: boolean;
	pollIntervalMs?: number | false;
}

export type CreateLobbyStoreInput<TConfig = unknown> = Omit<
	CreateLobbyInput,
	'userId' | 'game'
> & {
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	game: string | Game<any, any, any, any>;
	config?: TConfig;
};

export interface LobbyStore<TConfig = unknown>
	extends ReadableStore<LobbyStoreSnapshot<TConfig>> {
	create(input: CreateLobbyStoreInput<TConfig>): Promise<Lobby<TConfig>>;
	join(targetId?: string): Promise<Lobby<TConfig> | null>;
	joinByCode(code: string): Promise<Lobby<TConfig>>;
	setReady(ready: boolean): Promise<Lobby<TConfig> | null>;
	toggleReady(): Promise<Lobby<TConfig> | null>;
	start(): Promise<Match | MatchView | null>;
	leave(): Promise<Lobby<TConfig> | null>;
	close(): Promise<Lobby<TConfig> | null>;
	kick(targetUserId: string): Promise<Lobby<TConfig> | null>;
	rematch(matchId: string): Promise<Lobby<TConfig> | null>;
	refresh(): Promise<void>;
	reset(): void;
	setScope(lobbyId: string | null, userId?: string): void;
	setOptions(
		options: Partial<
			Pick<CreateLobbyStoreOptions<TConfig>, 'subscribe' | 'pollIntervalMs'>
		>,
	): void;
}

/**
 * Framework-agnostic reactive lobby store with monotonic version ordering,
 * subscription recovery polling, abortable fetches, and full lobby actions.
 */
export function createLobbyStore<TConfig = unknown>(
	bame: BameRuntime,
	options: CreateLobbyStoreOptions<TConfig>,
): LobbyStore<TConfig> {
	let currentUserId = options.userId;
	let currentLobbyId = options.initialLobby?.id ?? options.lobbyId ?? null;
	let subscribeEnabled = options.subscribe ?? true;
	let pollIntervalMs =
		options.pollIntervalMs === undefined ? 2000 : options.pollIntervalMs || 0;

	let lobby: Lobby<TConfig> | null = options.initialLobby ?? null;
	let version = lobby?.version ?? -1;
	let loading = Boolean(subscribeEnabled && currentLobbyId && !lobby);
	let acting = false;
	let error: string | null = null;
	let errorDetails: ErrorDetails | null = null;

	let disposed = false;
	let generation = 0;
	let unsubRealtime: Unsubscribe | null = null;
	let pollTimer: ReturnType<typeof setTimeout> | null = null;
	let refreshController: AbortController | null = null;

	const buildSnapshot = (): LobbyStoreSnapshot<TConfig> => {
		const isHost = lobby?.hostId === currentUserId;
		const isReady = Boolean(
			lobby?.members.find((m) => m.userId === currentUserId)?.ready,
		);
		const canStart = Boolean(
			lobby &&
				lobby.status === 'open' &&
				isHost &&
				lobby.members.length >= lobby.minPlayers &&
				lobby.members.length <= lobby.maxPlayers &&
				lobby.members.every((m) => m.ready),
		);
		return {
			lobby,
			lobbyId: lobby?.id ?? currentLobbyId,
			matchId: lobby?.matchId ?? null,
			isHost,
			isReady,
			canStart,
			loading,
			acting,
			error,
			errorDetails,
		};
	};

	const emitter = createListenerSet(buildSnapshot);

	const applySnapshot = (next: Lobby<TConfig> | null) => {
		if (!next) {
			version = -1;
			lobby = null;
			emitter.emit();
			return;
		}
		if (next.id === lobby?.id && next.version < version) return;
		version = next.version;
		lobby = next;
		currentLobbyId = next.id;
		emitter.emit();
	};

	const clearSub = () => {
		unsubRealtime?.();
		unsubRealtime = null;
		if (pollTimer) {
			clearTimeout(pollTimer);
			pollTimer = null;
		}
		refreshController?.abort();
		refreshController = null;
	};

	let activeRefresh: () => Promise<void> = async () => {};

	const bind = () => {
		clearSub();
		generation += 1;
		const gen = generation;
		const targetLobbyId = currentLobbyId;

		if (disposed || !subscribeEnabled || !targetLobbyId) {
			loading = false;
			activeRefresh = async () => {};
			emitter.emit();
			return;
		}

		const isCurrent = () => !disposed && gen === generation;
		const refresh = async () => {
			if (!isCurrent()) return;
			refreshController?.abort();
			const controller = new AbortController();
			refreshController = controller;
			const requestedAtVersion = version;
			try {
				const latest = (await withAbortSignal(
					bame,
					controller.signal,
				).lobbies.get<TConfig>(
					targetLobbyId,
					currentUserId,
				)) as Lobby<TConfig> | null;
				if (!isCurrent() || controller.signal.aborted) return;
				error = null;
				errorDetails = null;
				loading = false;
				if (latest || version === requestedAtVersion) {
					applySnapshot(latest);
				} else {
					emitter.emit();
				}
			} catch (err) {
				if (!isCurrent() || controller.signal.aborted || isAbortError(err)) {
					return;
				}
				const failure = toErrorFailure(err, 'Failed to load lobby');
				error = failure.error;
				errorDetails = failure.errorDetails;
				loading = false;
				emitter.emit();
			}
		};
		activeRefresh = refresh;

		loading = !lobby || lobby.id !== targetLobbyId;
		emitter.emit();

		unsubRealtime = bame.lobbies.subscribe(
			targetLobbyId,
			(next) => {
				if (!isCurrent()) return;
				error = null;
				errorDetails = null;
				applySnapshot(next as Lobby<TConfig>);
			},
			{
				userId: currentUserId,
				onReady: () => {
					if (isCurrent()) void refresh();
				},
				onError: (err) => {
					if (!isCurrent()) return;
					const failure = toErrorFailure(err, 'Lobby connection failed');
					error = failure.error;
					errorDetails = failure.errorDetails;
					emitter.emit();
				},
			},
		);

		void refresh();

		if (pollIntervalMs > 0) {
			const schedulePoll = () => {
				pollTimer = setTimeout(async () => {
					if (!isCurrent()) return;
					await refresh();
					if (isCurrent()) schedulePoll();
				}, pollIntervalMs);
			};
			schedulePoll();
		}
	};

	const runAction = async <T>(
		fn: () => Promise<T>,
		fallback: string,
	): Promise<T> => {
		error = null;
		errorDetails = null;
		acting = true;
		emitter.emit();
		try {
			return await fn();
		} catch (err) {
			const failure = toErrorFailure(err, fallback);
			error = failure.error;
			errorDetails = failure.errorDetails;
			emitter.emit();
			throw err;
		} finally {
			acting = false;
			emitter.emit();
		}
	};

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,

		create: (input: CreateLobbyStoreInput<TConfig>) =>
			runAction(async () => {
				const gameName =
					typeof input.game === 'string' ? input.game : input.game.name;
				const created = (await bame.lobbies.create({
					...input,
					game: gameName,
					userId: currentUserId,
				})) as Lobby<TConfig>;
				currentLobbyId = created.id;
				applySnapshot(created);
				bind();
				return created;
			}, 'Failed to create lobby'),

		join: (targetId?: string) =>
			runAction(async () => {
				const id = targetId ?? currentLobbyId;
				if (!id) return null;
				const joined = (await bame.lobbies.join({
					userId: currentUserId,
					lobbyId: id,
				})) as Lobby<TConfig>;
				currentLobbyId = joined.id;
				applySnapshot(joined);
				bind();
				return joined;
			}, 'Failed to join lobby'),

		joinByCode: (code: string) =>
			runAction(async () => {
				const joined = (await bame.lobbies.joinByCode({
					userId: currentUserId,
					code,
				})) as Lobby<TConfig>;
				currentLobbyId = joined.id;
				applySnapshot(joined);
				bind();
				return joined;
			}, 'Failed to join lobby by code'),

		setReady: (ready: boolean) =>
			runAction(async () => {
				if (!currentLobbyId) return null;
				const updated = (await bame.lobbies.setReady({
					userId: currentUserId,
					lobbyId: currentLobbyId,
					ready,
				})) as Lobby<TConfig>;
				applySnapshot(updated);
				return updated;
			}, 'Failed to update ready state'),

		toggleReady: () => {
			const current = emitter.getSnapshot().isReady;
			return runAction(async () => {
				if (!currentLobbyId) return null;
				const updated = (await bame.lobbies.setReady({
					userId: currentUserId,
					lobbyId: currentLobbyId,
					ready: !current,
				})) as Lobby<TConfig>;
				applySnapshot(updated);
				return updated;
			}, 'Failed to update ready state');
		},

		start: () =>
			runAction(async () => {
				if (!currentLobbyId) return null;
				const result = await bame.lobbies.start({
					userId: currentUserId,
					lobbyId: currentLobbyId,
				});
				void activeRefresh();
				return result;
			}, 'Failed to start match'),

		leave: () =>
			runAction(async () => {
				if (!currentLobbyId) return null;
				const updated = (await bame.lobbies.leave({
					userId: currentUserId,
					lobbyId: currentLobbyId,
				})) as Lobby<TConfig>;
				applySnapshot(updated);
				return updated;
			}, 'Failed to leave lobby'),

		close: () =>
			runAction(async () => {
				if (!currentLobbyId) return null;
				const updated = (await bame.lobbies.close({
					userId: currentUserId,
					lobbyId: currentLobbyId,
				})) as Lobby<TConfig>;
				applySnapshot(updated);
				return updated;
			}, 'Failed to close lobby'),

		kick: (targetUserId: string) =>
			runAction(async () => {
				if (!currentLobbyId) return null;
				const updated = (await bame.lobbies.kick({
					userId: currentUserId,
					lobbyId: currentLobbyId,
					targetUserId,
				})) as Lobby<TConfig>;
				applySnapshot(updated);
				return updated;
			}, 'Failed to kick member'),

		rematch: (matchId: string) =>
			runAction(async () => {
				if (!currentLobbyId) return null;
				const updated = (await bame.lobbies.rematch({
					userId: currentUserId,
					lobbyId: currentLobbyId,
					matchId,
				})) as Lobby<TConfig>;
				applySnapshot(updated);
				return updated;
			}, 'Failed to request rematch'),

		refresh: () => activeRefresh(),

		reset() {
			clearSub();
			generation += 1;
			currentLobbyId = null;
			lobby = null;
			version = -1;
			loading = false;
			acting = false;
			error = null;
			errorDetails = null;
			emitter.emit();
		},

		setScope(nextLobbyId: string | null, nextUserId?: string) {
			const nextUser = nextUserId ?? currentUserId;
			if (nextLobbyId === currentLobbyId && nextUser === currentUserId) return;
			const lobbyChanged = nextLobbyId !== currentLobbyId;
			currentLobbyId = nextLobbyId;
			currentUserId = nextUser;
			if (lobbyChanged) {
				lobby = null;
				version = -1;
			}
			bind();
		},

		setOptions(
			nextOptions: Partial<
				Pick<CreateLobbyStoreOptions<TConfig>, 'subscribe' | 'pollIntervalMs'>
			>,
		) {
			const nextSubscribe = nextOptions.subscribe ?? subscribeEnabled;
			const nextPoll =
				nextOptions.pollIntervalMs === undefined
					? pollIntervalMs
					: nextOptions.pollIntervalMs || 0;
			if (nextSubscribe === subscribeEnabled && nextPoll === pollIntervalMs) {
				return;
			}
			subscribeEnabled = nextSubscribe;
			pollIntervalMs = nextPoll;
			bind();
		},

		destroy() {
			disposed = true;
			clearSub();
			emitter.clear();
		},
	};
}

export type LobbySessionCloseReason = 'closed' | 'left' | 'removed';

export type LobbySessionView =
	| { screen: 'lobby' }
	| { screen: 'game'; matchId: string };

export interface LobbySessionSnapshot<TConfig = unknown> {
	lobby: Lobby<TConfig>;
	view: LobbySessionView;
	canStart: boolean;
	acting: boolean;
	error: string | null;
	errorDetails: ErrorDetails | null;
}

export interface CreateLobbySessionStoreOptions<TConfig = unknown> {
	userId: string;
	onClose?: (reason: LobbySessionCloseReason) => void;
	onMatchEntered?: (matchId: string) => void;
	initialScreen?: LobbySessionView;
	pollIntervalMs?: number | false;
	_initialLobbyType?: TConfig;
}

export interface LobbySessionStore<TConfig = unknown>
	extends ReadableStore<LobbySessionSnapshot<TConfig>> {
	startMatch(): Promise<Match | MatchView | null>;
	leaveOrClose(): Promise<void>;
	kickPlayer(targetUserId: string): Promise<Lobby<TConfig> | null>;
	prepareRematch(matchId?: string): Promise<Lobby<TConfig> | null>;
	returnToLobby(): void;
	resumeMatch(): void;
	setUserId(nextUserId: string): void;
}

/**
 * Headless online lobby session controller managing waiting-room <-> match
 * transitions, rematch resets, host close vs guest leave, and kick detection.
 */
export function createLobbySessionStore<TConfig = unknown>(
	bame: BameRuntime,
	initialLobby: Lobby<TConfig>,
	options: CreateLobbySessionStoreOptions<TConfig>,
): LobbySessionStore<TConfig> {
	let userId = options.userId;
	let view: LobbySessionView =
		options.initialScreen ??
		(initialLobby.status === 'started' && initialLobby.matchId
			? { screen: 'game', matchId: initialLobby.matchId }
			: { screen: 'lobby' });
	let lastKnownLobby = initialLobby;
	let closedNotified = false;
	let leaving = false;
	let suppressedMatchId: string | null = null;

	const lobbyStore = createLobbyStore<TConfig>(bame, {
		userId,
		lobbyId: initialLobby.id,
		initialLobby,
		subscribe: view.screen === 'lobby',
		pollIntervalMs: options.pollIntervalMs,
	});

	const notifyClose = (reason: LobbySessionCloseReason) => {
		if (closedNotified) return;
		closedNotified = true;
		options.onClose?.(reason);
	};

	const setView = (next: LobbySessionView) => {
		if (
			view.screen === next.screen &&
			(view.screen === 'lobby' ||
				(next.screen === 'game' && view.matchId === next.matchId))
		) {
			return;
		}
		view = next;
		lobbyStore.setOptions({ subscribe: next.screen === 'lobby' });
		if (next.screen === 'game') {
			options.onMatchEntered?.(next.matchId);
		}
	};

	const buildSnapshot = (): LobbySessionSnapshot<TConfig> => {
		const inner = lobbyStore.getSnapshot();
		const lobby = inner.lobby ?? lastKnownLobby;
		return {
			lobby,
			view,
			canStart: inner.canStart,
			acting: inner.acting,
			error: inner.error,
			errorDetails: inner.errorDetails,
		};
	};

	const emitter = createListenerSet(buildSnapshot);

	const unsub = lobbyStore.subscribe((snap) => {
		if (
			snap.errorDetails &&
			(snap.errorDetails.code === 'FORBIDDEN' ||
				snap.errorDetails.code === 'NOT_A_MEMBER')
		) {
			notifyClose(leaving ? 'left' : 'removed');
			emitter.emit();
			return;
		}

		if (!snap.lobby) {
			if (!snap.loading && !snap.errorDetails) {
				notifyClose(leaving ? 'left' : 'closed');
			}
			emitter.emit();
			return;
		}

		lastKnownLobby = snap.lobby;

		if (snap.lobby.status === 'closed') {
			suppressedMatchId = null;
			notifyClose(leaving ? 'left' : 'closed');
		} else if (!snap.lobby.members.some((m) => m.userId === userId)) {
			notifyClose(leaving ? 'left' : 'removed');
		} else if (snap.lobby.status === 'started' && snap.lobby.matchId) {
			if (snap.lobby.matchId !== suppressedMatchId) {
				suppressedMatchId = null;
				setView({ screen: 'game', matchId: snap.lobby.matchId });
			}
		} else {
			suppressedMatchId = null;
			if (snap.lobby.status === 'open' && view.screen === 'game') {
				setView({ screen: 'lobby' });
			}
		}
		emitter.emit();
	});

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,

		async startMatch() {
			suppressedMatchId = null;
			const match = await lobbyStore.start();
			if (match && 'id' in match) {
				setView({ screen: 'game', matchId: match.id });
				emitter.emit();
			}
			return match;
		},

		async leaveOrClose() {
			const lobby = emitter.getSnapshot().lobby;
			const isHost = lobby.hostId === userId;
			leaving = !isHost;
			try {
				if (isHost) {
					await lobbyStore.close();
					notifyClose('closed');
				} else {
					await lobbyStore.leave();
					notifyClose('left');
				}
			} catch (err) {
				leaving = false;
				throw err;
			}
		},

		kickPlayer: (targetUserId: string) => lobbyStore.kick(targetUserId),

		async prepareRematch(matchId?: string) {
			suppressedMatchId = null;
			const targetMatchId = matchId ?? emitter.getSnapshot().lobby.matchId;
			if (!targetMatchId) return null;
			const updated = await lobbyStore.rematch(targetMatchId);
			if (updated) {
				setView({ screen: 'lobby' });
				emitter.emit();
			}
			return updated;
		},

		returnToLobby() {
			suppressedMatchId = emitter.getSnapshot().lobby.matchId ?? null;
			setView({ screen: 'lobby' });
			emitter.emit();
		},

		resumeMatch() {
			suppressedMatchId = null;
			const lobby = emitter.getSnapshot().lobby;
			if (lobby.status === 'started' && lobby.matchId) {
				setView({ screen: 'game', matchId: lobby.matchId });
				emitter.emit();
			}
		},

		setUserId(nextUserId: string) {
			userId = nextUserId;
			lobbyStore.setScope(emitter.getSnapshot().lobby.id, nextUserId);
		},

		destroy() {
			unsub();
			lobbyStore.destroy();
			emitter.clear();
		},
	};
}
