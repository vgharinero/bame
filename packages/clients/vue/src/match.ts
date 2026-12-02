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
	createLocalMatchStore,
	createMatchesListStore,
	createMatchStore,
	createMoveActionStore,
	type MatchResultSummary,
	type MoveActionResult,
	type MoveActionStoreOptions,
	resolveMatchResult,
} from '@bame/vanilla';
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef } from './bind.js';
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

export interface UseMatchOptions {
	userId?: MaybeRefOrGetter<string | undefined>;
	pollIntervalMs?: number | false;
	slowActingMs?: number;
	autoSwitchSeat?: boolean;
	keepAwake?: boolean;
	onUserIdChange?: (userId: string) => void;
}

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
		matchId: computed(() => snap.value.matchId),
		userId: computed(() => snap.value.userId),
		view: computed(() => snap.value.view),
		state: computed(() => snap.value.state),
		turn: computed(() => snap.value.turn),
		status: computed(() => snap.value.status),
		result: computed(() => snap.value.result),
		isMyTurn: computed(() => snap.value.isMyTurn),
		isWaitingForMe: computed(() => snap.value.isWaitingForMe),
		loading: computed(() => snap.value.loading),
		acting: computed(() => snap.value.acting),
		slowActing: computed(() => snap.value.slowActing),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
		connection: computed(() => snap.value.connection),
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
		matchId: computed(() => snap.value.matchId),
		userId: computed(() => snap.value.userId),
		view: computed(() => snap.value.view),
		state: computed(() => snap.value.state),
		turn: computed(() => snap.value.turn),
		status: computed(() => snap.value.status),
		result: computed(() => snap.value.result),
		isMyTurn: computed(() => snap.value.isMyTurn),
		isWaitingForMe: computed(() => snap.value.isWaitingForMe),
		loading: computed(() => snap.value.loading),
		starting: computed(() => snap.value.starting),
		acting: computed(() => snap.value.acting),
		slowActing: computed(() => snap.value.slowActing),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
		connection: computed(() => snap.value.connection),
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

	const store = createMatchesListStore(bame, resolveFilter());
	const snap = bindStoreRef(store);

	watch(resolveFilter, (next) => {
		store.updateFilter(next);
	});

	return {
		matches: computed(() => snap.value.matches),
		loading: computed(() => snap.value.loading),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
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
		pending: computed(() => snap.value.pending),
		slowPending: computed(() => snap.value.slowPending),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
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
