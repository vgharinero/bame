import type { BameRuntime, TurnState } from '@bame/core';
import {
	type BotTurnContext,
	createBotTurnController,
	createLocalSessionStore,
	createPassAndPlayStore,
	createResponseWindowStore,
	deriveSessionRoster,
	type LocalSessionOptions,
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
import { bindStoreRef } from './bind.js';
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

export interface UseBotTurnOptions<TView, TProfile = unknown> {
	matchId: MaybeRefOrGetter<string | null>;
	state: MaybeRefOrGetter<TView | null>;
	turn?: MaybeRefOrGetter<TurnState | null | undefined>;
	aiPlayers?: MaybeRefOrGetter<ReadonlySet<string> | undefined>;
	actor?: MaybeRefOrGetter<string | undefined>;
	enabled: MaybeRefOrGetter<boolean>;
	delayMs?:
		| number
		| ((ctx: {
				actor: string;
				state: TView;
				turn: TurnState | null;
		  }) => number);
	speedMultiplier?: MaybeRefOrGetter<number | undefined>;
	profiles?: MaybeRefOrGetter<Readonly<Record<string, TProfile>> | undefined>;
	bame?: BameRuntime;
	runStep: (ctx: BotTurnContext<TView, TProfile>) => Promise<void>;
	onError?: (error: unknown) => void;
	deps?: () => readonly unknown[];
}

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
		actor: toValue(options.actor),
		enabled: toValue(options.enabled),
		delayMs: options.delayMs,
		speedMultiplier: toValue(options.speedMultiplier),
		profiles: toValue(options.profiles),
		bame,
		runStep: options.runStep,
		onError: options.onError,
		deps: options.deps?.(),
	});

	const store = createBotTurnController<TView, TProfile>(resolveOpts());
	const snap = bindStoreRef(store);

	watch(resolveOpts, (next) => {
		store.update(next);
	});

	return {
		running: computed(() => snap.value.running),
		error: computed(() => snap.value.error),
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
		screen: computed(() => snap.value.screen),
		setScreen: store.setScreen,
		seats: computed(() => snap.value.seats),
		setSeats: store.setSeats,
		activeSeat: computed(() => snap.value.activeSeat),
		setActiveSeat: store.setActiveSeat,
		startGame: store.startGame,
		leaveToLobby: store.leaveToLobby,
		addSeat: store.addSeat,
		removeSeat: store.removeSeat,
		updateSeat: store.updateSeat,
	};
}

export interface UseResponseWindowOptions
	extends Omit<ResponseWindowOptions, 'key' | 'active'> {
	key: MaybeRefOrGetter<string | undefined>;
	active: MaybeRefOrGetter<boolean>;
}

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

	const store = createResponseWindowStore(resolveOpts());
	const snap = bindStoreRef(store);

	watch(resolveOpts, (next) => {
		store.update(next);
	});

	return {
		deadline: computed(() => snap.value.deadline),
		remainingMs: computed(() => snap.value.remainingMs),
		expired: computed(() => snap.value.expired),
		ready: computed(() => snap.value.ready),
		arm: store.arm,
	};
}

export interface UsePassAndPlayGuardOptions {
	currentPlayerId?: MaybeRefOrGetter<string | null | undefined>;
	enabled?: MaybeRefOrGetter<boolean | undefined>;
}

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

	const store = createPassAndPlayStore(resolveOpts());
	const snap = bindStoreRef(store);

	watch(resolveOpts, (next) => {
		store.update(next);
	});

	return {
		isHidden: computed(() => snap.value.isHidden),
		playerId: computed(() => snap.value.playerId),
		reveal: store.reveal,
	};
}
