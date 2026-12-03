import type {
	Game,
	GameResult,
	ListMatchesFilter,
	MatchStatus,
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
	type MatchResultSummary,
	type MoveActionResult,
	type MoveActionStoreOptions,
	type PartialKeys,
	resolveMatchResult,
} from '@bame/vanilla';
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import {
	bindOptionsStore,
	bindStoreRef,
	snapshotRefs,
	type WithRefs,
} from './bind.js';
import { useKeepAwake, useWakeLock } from './browser.js';
import { useBame } from './provider.js';

export type {
	BoundMoves,
	ConnectionState,
	MatchResultSummary,
	MoveActionResult,
	MoveActionStoreOptions,
};
export { resolveMatchResult };

export type UseMatchOptions = WithRefs<
	PartialKeys<Omit<CreateMatchStoreOptions, 'matchId'>, 'userId'>,
	'userId'
> & {
	/** Hold a screen wake lock while the match is active (default `true`). */
	keepAwake?: boolean;
};

/**
 * Subscribe reactively to a live match view (`@bame/core`) in Vue 3.
 */
export function useMatch<
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
>(
	game: TGame,
	matchId: MaybeRefOrGetter<string | null>,
	options: UseMatchOptions = {},
) {
	const { bame, userId: ctxUserId, setUserId } = useBame();
	const resolvedUserId = () => toValue(options.userId) ?? ctxUserId.value;

	const store = createMatchStore(bame, game, {
		matchId: toValue(matchId),
		userId: resolvedUserId(),
		pollIntervalMs: options.pollIntervalMs,
		slowActingMs: options.slowActingMs,
		autoSwitchSeat: options.autoSwitchSeat,
		onUserIdChange: options.onUserIdChange ?? setUserId,
	});
	const snap = bindStoreRef(store);

	watch([() => toValue(matchId), resolvedUserId], ([nextId, nextUser]) => {
		store.setScope(nextId, nextUser);
	});

	const { enabled: keepAwakeEnabled } = useKeepAwake();
	useWakeLock(
		computed(() =>
			Boolean(
				(options.keepAwake ?? true) &&
					keepAwakeEnabled.value &&
					snap.value.status === 'active',
			),
		),
	);

	return {
		...snapshotRefs(snap),
		moves: store.moves,
		canMove: store.canMove,
		checkMove: store.checkMove,
		undo: store.undo,
		forfeit: store.forfeit,
		refresh: store.refresh,
		clearError: store.clearError,
	};
}

export interface UseLocalMatchOptions<TConfig = unknown>
	extends Omit<CreateLocalMatchStoreOptions<TConfig>, 'userId'> {}

/**
 * Turnkey Vue composable for singleplayer and local hotseat matches.
 */
export function useLocalMatch<
	// biome-ignore lint/suspicious/noExplicitAny: generic game inference
	TGame extends Game<any, any, any, any>,
	TConfig = unknown,
>(game: TGame, options: UseLocalMatchOptions<TConfig> = {}) {
	const { bame, userId, setUserId } = useBame();
	const store = createLocalMatchStore(bame, game, {
		...options,
		userId: userId.value,
		onUserIdChange: (nextUserId) => {
			setUserId(nextUserId);
			options.onUserIdChange?.(nextUserId);
		},
	});
	const snap = bindStoreRef(store);

	watch(userId, (nextUser) => {
		store.setUserId(nextUser);
	});

	return {
		...snapshotRefs(snap),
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
}

/**
 * Query and refresh the visible matches directory in Vue 3.
 */
export function useMatchesList(
	filter?: MaybeRefOrGetter<ListMatchesFilter | undefined>,
) {
	const { bame, userId } = useBame();
	const resolveFilter = (): ListMatchesFilter => ({
		userId: userId.value,
		...toValue(filter),
	});

	const { store, snap } = bindOptionsStore(
		(next) => createMatchesListStore(bame, next),
		resolveFilter,
		(target, next) => target.updateFilter(next),
	);

	return {
		...snapshotRefs(snap),
		refresh: store.refresh,
	};
}

/**
 * Scope-guarded async move runner preventing late responses from clobbering
 * newer interactions.
 */
export function useMoveAction(
	scope: MaybeRefOrGetter<string> = 'default',
	options: MoveActionStoreOptions = {},
) {
	const store = createMoveActionStore(toValue(scope), options);
	const snap = bindStoreRef(store);

	watch(
		() => toValue(scope),
		(nextScope) => store.setScope(nextScope),
	);

	return {
		...snapshotRefs(snap),
		clearError: store.clearError,
		run: store.run,
	};
}

/**
 * Computed composable wrapper around `resolveMatchResult` in Vue 3.
 */
export function useMatchResult(
	status: MaybeRefOrGetter<MatchStatus | null>,
	result?: MaybeRefOrGetter<GameResult | undefined>,
) {
	return computed(() =>
		resolveMatchResult(toValue(status), result ? toValue(result) : undefined),
	);
}
