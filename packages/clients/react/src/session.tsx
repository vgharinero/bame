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
	createContext,
	type Dispatch,
	type ReactNode,
	type SetStateAction,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useOptionalBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

export type { BotTurnContext, SessionSeat };
export { resolveBotActor };

const PlayerNamesContext = createContext<Readonly<Record<string, string>>>({});

export interface PlayerNamesProviderProps {
	names: Readonly<Record<string, string>>;
	children: ReactNode;
}

/**
 * Provide a `playerId -> displayName` mapping to descendant components.
 */
export function PlayerNamesProvider({
	names,
	children,
}: PlayerNamesProviderProps) {
	return (
		<PlayerNamesContext.Provider value={names}>
			{children}
		</PlayerNamesContext.Provider>
	);
}

/**
 * Read the nearest `PlayerNamesProvider` map (defaults to an empty map).
 */
export function usePlayerNames(): Readonly<Record<string, string>> {
	return useContext(PlayerNamesContext);
}

/**
 * Return a resolver converting `playerId` into its display name or fallback ID.
 */
export function usePlayerName(): (id: string) => string {
	const names = usePlayerNames();
	return useCallback((id: string) => names[id] || id, [names]);
}

/**
 * Local UI selection state that automatically resets when `scope` changes.
 */
export function useScopedSelection<TSelection>(
	scope: unknown,
	initialValue: TSelection,
): readonly [TSelection, Dispatch<SetStateAction<TSelection>>, () => void];
export function useScopedSelection<TSelection>(
	scope: unknown,
	initialValue?: TSelection | null,
): readonly [
	TSelection | null,
	Dispatch<SetStateAction<TSelection | null>>,
	() => void,
];
export function useScopedSelection<TSelection>(
	scope: unknown,
	initialValue: TSelection | null = null,
) {
	const [selection, setSelection] = useState<TSelection | null>(initialValue);
	const initialRef = useRef(initialValue);
	initialRef.current = initialValue;

	const reset = useCallback(() => {
		setSelection(initialRef.current);
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reset selection whenever the scope changes
	useEffect(() => {
		setSelection(initialRef.current);
	}, [scope]);

	return [selection, setSelection, reset] as const;
}

/**
 * Derive player IDs, human IDs, AI set, avatars, and bot profiles from a roster.
 */
export function useSessionRoster<
	TSeat extends SessionSeat<TProfile>,
	TProfile = unknown,
>(seats: readonly TSeat[]) {
	return useMemo(() => deriveSessionRoster<TSeat, TProfile>(seats), [seats]);
}

export interface UseBotTurnOptions<TView, TProfile = unknown> {
	matchId: string | null;
	state: TView | null;
	turn?: TurnState | null;
	aiPlayers?: ReadonlySet<string>;
	/** Explicit actor ID; defaults to `resolveBotActor(turn, aiPlayers)`. */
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
	bame?: BameRuntime;
	runStep: (ctx: BotTurnContext<TView, TProfile>) => Promise<void>;
	onError?: (error: unknown) => void;
	/** Additional dependency values that should reschedule the pending bot turn. */
	deps?: readonly unknown[];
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
			'useBotTurn requires <BameProvider> or an explicit options.bame runtime',
		);
	}

	const extraDeps = options.deps ?? [];
	const { store, snapshot } = useVanillaStore(
		() =>
			createBotTurnController<TView, TProfile>({
				...options,
				bame,
			}),
		[bame],
		(instance) =>
			instance.update({
				...options,
				bame,
			}),
		[
			bame,
			options.matchId,
			options.state,
			options.turn,
			options.aiPlayers,
			options.actor,
			options.enabled,
			options.delayMs,
			options.speedMultiplier,
			options.profiles,
			options.runStep,
			options.onError,
			...extraDeps,
		],
	);

	return {
		running: snapshot.running,
		error: snapshot.error,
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
	const { store, snapshot } = useVanillaStore(
		() => createLocalSessionStore(options),
		[],
	);

	return {
		screen: snapshot.screen,
		setScreen: store.setScreen,
		seats: snapshot.seats,
		setSeats: store.setSeats,
		activeSeat: snapshot.activeSeat,
		setActiveSeat: store.setActiveSeat,
		startGame: store.startGame,
		leaveToLobby: store.leaveToLobby,
		addSeat: store.addSeat,
		removeSeat: store.removeSeat,
		updateSeat: store.updateSeat,
	};
}

export type UseResponseWindowOptions = ResponseWindowOptions;

/**
 * Track a keyed response window timer with automatic countdown and expiry callback.
 */
export function useResponseWindow(options: UseResponseWindowOptions) {
	const { store, snapshot } = useVanillaStore(
		() => createResponseWindowStore(options),
		[],
		(instance) => instance.update(options),
		[
			options.key,
			options.active,
			options.durationMs,
			options.autoStart,
			options.onTimeout,
		],
	);

	return {
		deadline: snapshot.deadline,
		remainingMs: snapshot.remainingMs,
		expired: snapshot.expired,
		ready: snapshot.ready,
		arm: store.arm,
	};
}

export type UsePassAndPlayGuardOptions = PassAndPlayOptions;

/**
 * Headless controller for hotseat pass-and-play turn privacy screens.
 */
export function usePassAndPlayGuard(options: UsePassAndPlayGuardOptions) {
	const { store, snapshot } = useVanillaStore(
		() => createPassAndPlayStore(options),
		[],
		(instance) => instance.update(options),
		[options.currentPlayerId, options.enabled],
	);

	return {
		isHidden: snapshot.isHidden,
		playerId: snapshot.playerId,
		reveal: store.reveal,
	};
}
