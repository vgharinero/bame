import type {
	Game,
	GameResult,
	ListMatchesFilter,
	MatchStatus,
	MoveResult,
	MovesOf,
	ViewOf,
} from '@bame/core';
import {
	type BoundMoves,
	type ConnectionState,
	createLocalMatchStore,
	createMatchesListStore,
	createMatchStore,
	createMoveActionStore,
	type MatchResultSummary,
	type MoveActionResult,
	type MoveActionStoreOptions,
	resolveMatchResult,
} from '@bame/vanilla';
import { useCallback, useMemo, useRef } from 'react';
import { useKeepAwake, useWakeLock } from './browser.js';
import { useBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

export type {
	BoundMoves,
	ConnectionState,
	MatchResultSummary,
	MoveActionResult,
};
export { resolveMatchResult };
export type UseMoveActionOptions = MoveActionStoreOptions;

function staleMatchResult(): MoveResult {
	return {
		ok: false,
		code: 'STALE_MATCH',
		error: 'Match or seat changed',
	};
}

export interface UseMatchOptions {
	userId?: string;
	pollIntervalMs?: number | false;
	slowActingMs?: number;
	autoSwitchSeat?: boolean;
	keepAwake?: boolean;
	onUserIdChange?: (userId: string) => void;
}

/**
 * Subscribe to a live match, track turn/connection status, and expose typed moves.
 */
export const useMatch = <
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
>(
	game: TGame,
	matchId: string | null | undefined,
	options: UseMatchOptions = {},
) => {
	const { bame, userId: contextUserId, setUserId } = useBame();
	const userId = options.userId ?? contextUserId;
	const seatCallbackRef = useRef(options.onUserIdChange ?? setUserId);
	seatCallbackRef.current = options.onUserIdChange ?? setUserId;

	const { store, snapshot } = useVanillaStore(
		() =>
			createMatchStore(bame, game, {
				userId,
				matchId: matchId ?? null,
				pollIntervalMs: options.pollIntervalMs,
				slowActingMs: options.slowActingMs,
				autoSwitchSeat: options.autoSwitchSeat,
				onUserIdChange: (next) => seatCallbackRef.current(next),
			}),
		[bame, game],
		(instance) => {
			instance.setScope(matchId ?? null, userId);
			instance.setOptions({
				pollIntervalMs: options.pollIntervalMs,
				slowActingMs: options.slowActingMs,
				autoSwitchSeat: options.autoSwitchSeat,
				onUserIdChange: (next) => seatCallbackRef.current(next),
			});
		},
		[
			matchId,
			userId,
			options.pollIntervalMs,
			options.slowActingMs,
			options.autoSwitchSeat,
		],
	);

	const { enabled: keepAwakeEnabled } = useKeepAwake();
	useWakeLock(
		Boolean(
			(options.keepAwake ?? true) &&
				keepAwakeEnabled &&
				snapshot.status === 'active',
		),
	);

	const capturedMatchId = matchId ?? null;
	const scopeMismatch =
		snapshot.userId !== userId || snapshot.matchId !== capturedMatchId;
	const view = scopeMismatch ? null : snapshot.view;

	const moves = useMemo(
		() =>
			new Proxy(
				{},
				{
					get: (_target, prop) => {
						if (typeof prop !== 'string') return undefined;
						return (...args: unknown[]) => {
							const current = store.getSnapshot();
							if (
								current.matchId !== capturedMatchId ||
								current.userId !== userId
							) {
								return Promise.resolve(staleMatchResult());
							}
							const fn = (
								store.moves as unknown as Record<
									string,
									(...a: unknown[]) => Promise<MoveResult>
								>
							)[prop];
							return fn(...args);
						};
					},
				},
			) as BoundMoves<MovesOf<TGame>, ViewOf<TGame>>,
		[store, capturedMatchId, userId],
	);

	const undo = useCallback(() => {
		const current = store.getSnapshot();
		if (current.matchId !== capturedMatchId || current.userId !== userId) {
			return Promise.resolve(staleMatchResult());
		}
		return store.undo();
	}, [store, capturedMatchId, userId]);

	const forfeit = useCallback(() => {
		const current = store.getSnapshot();
		if (current.matchId !== capturedMatchId || current.userId !== userId) {
			return Promise.resolve(staleMatchResult());
		}
		return store.forfeit();
	}, [store, capturedMatchId, userId]);

	return {
		matchId: capturedMatchId,
		userId,
		view,
		state: (view?.state ?? null) as ViewOf<TGame> | null,
		turn: view?.turn ?? null,
		status: view?.status ?? null,
		result: view?.result,
		isMyTurn: scopeMismatch ? false : snapshot.isMyTurn,
		isWaitingForMe: scopeMismatch ? false : snapshot.isWaitingForMe,
		loading: scopeMismatch ? Boolean(capturedMatchId) : snapshot.loading,
		acting: scopeMismatch ? false : snapshot.acting,
		slowActing: scopeMismatch ? false : snapshot.slowActing,
		error: scopeMismatch ? null : snapshot.error,
		errorDetails: scopeMismatch ? null : snapshot.errorDetails,
		connection: scopeMismatch
			? capturedMatchId
				? 'connecting'
				: 'disconnected'
			: snapshot.connection,
		moves,
		canMove: store.canMove,
		checkMove: store.checkMove,
		undo,
		forfeit,
		refresh: store.refresh,
		clearError: store.clearError,
	};
};

export interface UseLocalMatchOptions<TConfig = unknown> {
	players?: readonly string[];
	config?: TConfig;
	autoStart?: boolean;
	autoSwitchSeat?: boolean;
	pollIntervalMs?: number | false;
	slowActingMs?: number;
	onUserIdChange?: (userId: string) => void;
}

/**
 * Turnkey local match hook for singleplayer and hotseat multiplayer games.
 */
export const useLocalMatch = <
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
	TConfig = unknown,
>(
	game: TGame,
	options: UseLocalMatchOptions<TConfig> = {},
) => {
	const { bame, userId, setUserId } = useBame();
	const seatCallbackRef = useRef(options.onUserIdChange ?? setUserId);
	seatCallbackRef.current = options.onUserIdChange ?? setUserId;
	const playersKey = options.players ? options.players.join('\0') : '';
	const configKey =
		options.config === undefined ? '' : JSON.stringify(options.config);

	const { store, snapshot } = useVanillaStore(
		() =>
			createLocalMatchStore(bame, game, {
				userId,
				players: options.players,
				config: options.config,
				autoStart: options.autoStart,
				autoSwitchSeat: options.autoSwitchSeat,
				pollIntervalMs: options.pollIntervalMs,
				slowActingMs: options.slowActingMs,
				onUserIdChange: (next) => seatCallbackRef.current(next),
			}),
		[bame, game, playersKey, configKey],
		(instance) => {
			instance.setUserId(userId);
		},
		[userId],
	);

	const scopeMismatch = snapshot.userId !== userId;
	const view = scopeMismatch ? null : snapshot.view;

	return {
		matchId: snapshot.matchId,
		userId,
		view,
		state: (view?.state ?? null) as ViewOf<TGame> | null,
		turn: view?.turn ?? null,
		status: view?.status ?? null,
		result: view?.result,
		isMyTurn: scopeMismatch ? false : snapshot.isMyTurn,
		isWaitingForMe: scopeMismatch ? false : snapshot.isWaitingForMe,
		loading: scopeMismatch ? true : snapshot.loading,
		starting: snapshot.starting,
		acting: scopeMismatch ? false : snapshot.acting,
		slowActing: scopeMismatch ? false : snapshot.slowActing,
		error: scopeMismatch ? null : snapshot.error,
		errorDetails: scopeMismatch ? null : snapshot.errorDetails,
		connection: scopeMismatch ? 'connecting' : snapshot.connection,
		moves: store.moves,
		canMove: store.canMove,
		checkMove: store.checkMove,
		undo: store.undo,
		forfeit: store.forfeit,
		refresh: store.refresh,
		clearError: store.clearError,
		startMatch: store.startMatch,
		restart: store.restart,
	};
};

/**
 * Query and refresh the visible matches directory.
 */
export const useMatchesList = (filter?: ListMatchesFilter) => {
	const { bame, userId } = useBame();
	const effectiveFilter: ListMatchesFilter = {
		userId,
		...filter,
	};
	const filterKey = JSON.stringify(effectiveFilter);

	const { store, snapshot } = useVanillaStore(
		() => createMatchesListStore(bame, effectiveFilter),
		[bame, userId],
		(instance) => instance.updateFilter(effectiveFilter),
		[filterKey],
	);

	return {
		matches: snapshot.matches,
		loading: snapshot.loading,
		error: snapshot.error,
		errorDetails: snapshot.errorDetails,
		refresh: store.refresh,
	};
};

/**
 * Scope-guarded async move runner preventing late responses from clobbering
 * newer interactions.
 */
export function useMoveAction(
	scope = 'default',
	options: UseMoveActionOptions = {},
) {
	const { store, snapshot } = useVanillaStore(
		() => createMoveActionStore(scope, options),
		[options.slowPendingMs],
		(instance) => instance.setScope(scope),
		[scope],
	);

	return {
		pending: snapshot.pending,
		slowPending: snapshot.slowPending,
		error: snapshot.error,
		errorDetails: snapshot.errorDetails,
		clearError: store.clearError,
		run: store.run,
	};
}

/**
 * Memoized hook wrapper around `resolveMatchResult`.
 */
export function useMatchResult(
	status: MatchStatus | null,
	result?: GameResult,
): MatchResultSummary | null {
	return useMemo(() => resolveMatchResult(status, result), [status, result]);
}
