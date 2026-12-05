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
	type CreateLocalMatchStoreOptions,
	type CreateMatchStoreOptions,
	createLocalMatchStore,
	createMatchesListStore,
	createMatchStore,
	createMoveActionStore,
	type LocalMatchStoreSnapshot,
	type MatchResultSummary,
	type MatchStore,
	type MatchStoreSnapshot,
	type MoveActionResult,
	type MoveActionStoreOptions,
	type PartialKeys,
	resolveMatchResult,
} from '@bame/vanilla';
import { useMemo, useRef } from 'react';
import { useKeepAwake, useWakeLock } from './browser.js';
import { useBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

export type {
	BoundMoves,
	ConnectionState,
	MatchResultSummary,
	MatchStore,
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

/**
 * Match snapshot fields as a hook returns them. While the store still serves a
 * previous match or seat (`stale`), every field reads as the neutral `pending`
 * state so components never render another seat's view.
 */
function matchFields<TView>(
	snapshot: MatchStoreSnapshot<TView>,
	stale: boolean,
	pending: { loading: boolean; connection: ConnectionState },
) {
	if (!stale) return snapshot;
	return {
		...snapshot,
		view: null,
		state: null,
		turn: null,
		status: null,
		result: undefined,
		isMyTurn: false,
		isWaitingForMe: false,
		acting: false,
		slowActing: false,
		error: null,
		errorDetails: null,
		...pending,
	} satisfies MatchStoreSnapshot<TView>;
}

export type UseMatchOptions = PartialKeys<
	Omit<CreateMatchStoreOptions, 'matchId'>,
	'userId'
> & {
	/** Hold a screen wake lock while the match is active (default `true`). */
	keepAwake?: boolean;
};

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
	const stale =
		snapshot.userId !== userId || snapshot.matchId !== capturedMatchId;

	// Actions issued after the hook moved to another match/seat must not reach the old one.
	const { moves, undo, forfeit } = useMemo(() => {
		const guard =
			<TArgs extends unknown[]>(
				action: (...args: TArgs) => Promise<MoveResult>,
			) =>
			(...args: TArgs): Promise<MoveResult> => {
				const current = store.getSnapshot();
				return current.matchId !== capturedMatchId || current.userId !== userId
					? Promise.resolve(staleMatchResult())
					: action(...args);
			};
		const bound = store.moves as unknown as Record<
			string,
			(...args: unknown[]) => Promise<MoveResult>
		>;
		return {
			moves: new Proxy(
				{},
				{
					get: (_target, prop) =>
						typeof prop === 'string'
							? guard((...args: unknown[]) => bound[prop](...args))
							: undefined,
				},
			) as BoundMoves<MovesOf<TGame>, ViewOf<TGame>>,
			undo: guard(() => store.undo()),
			forfeit: guard(() => store.forfeit()),
		};
	}, [store, capturedMatchId, userId]);

	return {
		...matchFields(snapshot as MatchStoreSnapshot<ViewOf<TGame>>, stale, {
			loading: Boolean(capturedMatchId),
			connection: capturedMatchId ? 'connecting' : 'disconnected',
		}),
		matchId: capturedMatchId,
		userId,
		moves,
		canMove: store.canMove,
		checkMove: store.checkMove,
		undo,
		forfeit,
		refresh: store.refresh,
		clearError: store.clearError,
	};
};

export type UseLocalMatchOptions<TConfig = unknown> = Omit<
	CreateLocalMatchStoreOptions<TConfig>,
	'userId'
>;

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
				seed: options.seed,
				autoStart: options.autoStart,
				autoSwitchSeat: options.autoSwitchSeat,
				pollIntervalMs: options.pollIntervalMs,
				slowActingMs: options.slowActingMs,
				onUserIdChange: (next) => seatCallbackRef.current(next),
			}),
		[bame, game, playersKey, configKey, options.seed],
		(instance) => {
			instance.setUserId(userId);
		},
		[userId],
	);

	return {
		...matchFields(
			snapshot as LocalMatchStoreSnapshot<ViewOf<TGame>>,
			snapshot.userId !== userId,
			{ loading: true, connection: 'connecting' },
		),
		userId,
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
		...snapshot,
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
		...snapshot,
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
