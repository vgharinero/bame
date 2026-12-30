import {
	type BotTurnContext,
	type BotTurnOptions,
	createBotTurnController,
	createLocalSessionStore,
	createPassAndPlayStore,
	createResponseWindowStore,
	deriveSessionRoster,
	type LocalSessionOptions,
	type PartialKeys,
	type PassAndPlayOptions,
	type ResponseWindowOptions,
	resolveBotActor,
	type SessionSeat,
} from '@bame/vanilla';
import {
	computed,
	type InjectionKey,
	inject,
	type MaybeRefOrGetter,
	provide,
	type Ref,
	ref,
	toValue,
	watch,
} from 'vue';
import {
	bindOptionsStore,
	bindStoreRef,
	snapshotRefs,
	type WithRefs,
} from './bind.js';
import { useOptionalBame } from './provider.js';

export type { BotTurnContext, SessionSeat };
export { resolveBotActor };

const PLAYER_NAMES_KEY: InjectionKey<Ref<Readonly<Record<string, string>>>> =
	Symbol('bame:playerNames');

/**
 * Provide a `playerId -> displayName` mapping to descendant Vue components.
 */
export function providePlayerNames(
	names: MaybeRefOrGetter<Readonly<Record<string, string>>>,
): Ref<Readonly<Record<string, string>>> {
	const resolved = computed(() => toValue(names));
	provide(PLAYER_NAMES_KEY, resolved);
	return resolved;
}

/**
 * Read the nearest `providePlayerNames()` map (defaults to `{}`).
 */
export function usePlayerNames(): Ref<Readonly<Record<string, string>>> {
	return inject(PLAYER_NAMES_KEY, ref<Readonly<Record<string, string>>>({}));
}

/**
 * Return a resolver converting `playerId` into its display name or fallback ID.
 */
export function usePlayerName(): (id: string) => string {
	const names = usePlayerNames();
	return (id: string) => names.value[id] || id;
}

/**
 * Local UI selection ref that automatically resets when `scope` changes.
 */
export function useScopedSelection<TSelection>(
	scope: MaybeRefOrGetter<unknown>,
	initialValue: TSelection,
): readonly [
	Ref<TSelection>,
	(next: TSelection | ((prev: TSelection) => TSelection)) => void,
	() => void,
];
export function useScopedSelection<TSelection>(
	scope: MaybeRefOrGetter<unknown>,
	initialValue?: TSelection | null,
): readonly [
	Ref<TSelection | null>,
	(
		next: TSelection | null | ((prev: TSelection | null) => TSelection | null),
	) => void,
	() => void,
];
export function useScopedSelection<TSelection>(
	scope: MaybeRefOrGetter<unknown>,
	initialValue: TSelection | null = null,
) {
	const selection = ref<TSelection | null>(
		initialValue,
	) as Ref<TSelection | null>;
	const setSelection = (
		next: TSelection | null | ((prev: TSelection | null) => TSelection | null),
	) => {
		selection.value =
			typeof next === 'function'
				? (next as (prev: TSelection | null) => TSelection | null)(
						selection.value,
					)
				: next;
	};
	const reset = () => {
		selection.value = initialValue;
	};

	watch(() => toValue(scope), reset);

	return [selection, setSelection, reset] as const;
}

/**
 * Derive player IDs, human IDs, AI set, avatars, and bot profiles from a roster.
 */
export function useSessionRoster<
	TSeat extends SessionSeat<TProfile>,
	TProfile = unknown,
>(seats: MaybeRefOrGetter<readonly TSeat[]>) {
	return computed(() => deriveSessionRoster<TSeat, TProfile>(toValue(seats)));
}

export type UseBotTurnOptions<TView, TProfile = unknown> = WithRefs<
	PartialKeys<Omit<BotTurnOptions<TView, TProfile>, 'deps'>, 'bame'>,
	| 'matchId'
	| 'state'
	| 'turn'
	| 'aiPlayers'
	| 'players'
	| 'actor'
	| 'enabled'
	| 'speedMultiplier'
	| 'profiles'
	| 'resetKey'
> & {
	/** Additional reactive values that should reschedule the pending bot turn. */
	deps?: () => readonly unknown[];
};

/**
 * Schedule and execute delayed bot turns for local or hosted AI players.
 */
export function useBotTurn<TView, TProfile = unknown>(
	options: UseBotTurnOptions<TView, TProfile>,
) {
	const ctx = useOptionalBame();
	const bame = options.bame ?? ctx?.bame;
	if (!bame) {
		throw new Error(
			'useBotTurn() requires provideBame() or an explicit options.bame runtime',
		);
	}

	const resolveOpts = () => ({
		matchId: toValue(options.matchId),
		state: toValue(options.state),
		turn: toValue(options.turn),
		aiPlayers: toValue(options.aiPlayers),
		players: toValue(options.players),
		actor: toValue(options.actor),
		enabled: toValue(options.enabled),
		delayMs: options.delayMs,
		speedMultiplier: toValue(options.speedMultiplier),
		profiles: toValue(options.profiles),
		bame,
		runStep: options.runStep,
		onError: options.onError,
		deps: options.deps?.(),
		resetKey: toValue(options.resetKey),
	});

	const { store, snap } = bindOptionsStore(
		createBotTurnController<TView, TProfile>,
		resolveOpts,
	);

	return {
		...snapshotRefs(snap),
		clearError: store.clearError,
	};
}

export type UseLocalSessionOptions<TSeat extends { id: string }> =
	LocalSessionOptions<TSeat>;

/**
 * Manage local hot-seat lobby-to-game screen transitions and seat rosters.
 */
export function useLocalSession<TSeat extends { id: string }>(
	options: UseLocalSessionOptions<TSeat>,
) {
	const store = createLocalSessionStore(options);
	const snap = bindStoreRef(store);

	return {
		...snapshotRefs(snap),
		setScreen: store.setScreen,
		setSeats: store.setSeats,
		setActiveSeat: store.setActiveSeat,
		startGame: store.startGame,
		leaveToLobby: store.leaveToLobby,
		addSeat: store.addSeat,
		removeSeat: store.removeSeat,
		updateSeat: store.updateSeat,
	};
}

export type UseResponseWindowOptions = WithRefs<
	ResponseWindowOptions,
	'key' | 'active'
>;

/**
 * Track a keyed response window timer with automatic countdown and expiry callback.
 */
export function useResponseWindow(options: UseResponseWindowOptions) {
	const resolveOpts = () => ({
		key: toValue(options.key),
		active: toValue(options.active),
		durationMs: options.durationMs,
		autoStart: options.autoStart,
		onTimeout: options.onTimeout,
	});

	const { store, snap } = bindOptionsStore(
		createResponseWindowStore,
		resolveOpts,
	);

	return {
		...snapshotRefs(snap),
		arm: store.arm,
	};
}

export type UsePassAndPlayGuardOptions = WithRefs<
	PassAndPlayOptions,
	'currentPlayerId' | 'enabled'
>;

/**
 * Headless composable for hotseat pass-and-play turn privacy screens in Vue 3.
 */
export function usePassAndPlayGuard(options: UsePassAndPlayGuardOptions = {}) {
	const resolveOpts = (): PassAndPlayOptions => ({
		currentPlayerId: options.currentPlayerId
			? toValue(options.currentPlayerId)
			: undefined,
		enabled: options.enabled ? toValue(options.enabled) : undefined,
	});

	const { store, snap } = bindOptionsStore(createPassAndPlayStore, resolveOpts);

	return {
		...snapshotRefs(snap),
		reveal: store.reveal,
	};
}
