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

export type UseBotTurnOptions<TView, TProfile = unknown> = PartialKeys<
	BotTurnOptions<TView, TProfile>,
	'bame'
>;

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
			options.players,
			options.actor,
			options.enabled,
			options.delayMs,
			options.speedMultiplier,
			options.profiles,
			options.runStep,
			options.onError,
			options.resetKey,
			...extraDeps,
		],
	);

	return {
		...snapshot,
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
		...snapshot,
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
		...snapshot,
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
		...snapshot,
		reveal: store.reveal,
	};
}
