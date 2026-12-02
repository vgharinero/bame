import type { BameRuntime, TurnState } from '@bame/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalBame } from './hooks.js';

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
export function useSessionRoster<
	TSeat extends SessionSeat<TProfile>,
	TProfile = unknown,
>(seats: readonly TSeat[]) {
	return useMemo(() => {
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
	}, [seats]);
}

/**
 * Determine which AI seat (if any) should act next. Checks out-of-turn
 * `turn.waitingFor` interrupts before falling back to `turn.currentPlayerId`.
 */
export function resolveBotActor(
	turn: Pick<TurnState, 'currentPlayerId' | 'waitingFor'> | null | undefined,
	aiPlayers: ReadonlySet<string>,
): string | undefined {
	if (!turn || aiPlayers.size === 0) return undefined;
	if (turn.waitingFor?.length) {
		return turn.waitingFor.find((playerId) => aiPlayers.has(playerId));
	}
	return aiPlayers.has(turn.currentPlayerId) ? turn.currentPlayerId : undefined;
}

export interface BotTurnContext<TView, TProfile = unknown> {
	matchId: string;
	actor: string;
	state: TView;
	turn: TurnState | null;
	bame: BameRuntime;
	profile?: TProfile;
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
 * Schedule and serialize AI decisions for both active turns and out-of-turn
 * `waitingFor` prompts.
 */
export function useBotTurn<TView, TProfile = unknown>(
	options: UseBotTurnOptions<TView, TProfile>,
) {
	const optionalBame = useOptionalBame();
	const bame = options.bame ?? optionalBame?.bame;
	const turn = options.turn ?? null;
	const actor =
		options.actor ??
		(options.aiPlayers ? resolveBotActor(turn, options.aiPlayers) : undefined);
	const profile =
		actor && options.profiles ? options.profiles[actor] : undefined;
	const speedMultiplier = options.speedMultiplier ?? 1;

	const matchId = options.matchId;
	const enabled = options.enabled;
	const state = options.state;
	const errorScope = `${matchId ?? ''}:${String(enabled)}:${actor ?? ''}`;

	const [errorState, setErrorState] = useState<{
		scope: string;
		value: unknown;
	}>({ scope: errorScope, value: null });
	const error = errorState.scope === errorScope ? errorState.value : null;
	const setError = (value: unknown) =>
		setErrorState({ scope: errorScope, value });
	const [running, setRunning] = useState(false);
	const mountedRef = useRef(true);
	const inFlight = useRef<Promise<void> | null>(null);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);
	const callbacksRef = useRef({
		runStep: options.runStep,
		onError: options.onError,
		delayMs: options.delayMs,
	});
	callbacksRef.current = {
		runStep: options.runStep,
		onError: options.onError,
		delayMs: options.delayMs,
	};

	const numericDelay =
		typeof options.delayMs === 'number' ? options.delayMs : undefined;

	// biome-ignore lint/correctness/useExhaustiveDependencies: callers opt into extra invalidation deps explicitly
	useEffect(() => {
		if (!enabled || !matchId || !actor || !state || !bame) return;
		const resolvedBame = bame;
		const resolvedActor = actor;
		const resolvedState = state;
		let disposed = false;

		const rawDelay =
			typeof callbacksRef.current.delayMs === 'function'
				? callbacksRef.current.delayMs({
						actor: resolvedActor,
						state: resolvedState,
						turn,
					})
				: (callbacksRef.current.delayMs ?? 400);
		const delay = Math.max(0, Math.round(rawDelay * speedMultiplier));

		const timer = setTimeout(async () => {
			if (inFlight.current) {
				await inFlight.current.catch(() => {});
			}
			if (disposed) return;

			const task = callbacksRef.current.runStep({
				matchId,
				actor: resolvedActor,
				state: resolvedState,
				turn,
				bame: resolvedBame,
				profile,
			});
			inFlight.current = task;
			setRunning(true);
			try {
				await task;
				if (!disposed) setError(null);
			} catch (failure) {
				if (!disposed) {
					setError(failure);
					callbacksRef.current.onError?.(failure);
				}
			} finally {
				if (inFlight.current === task) {
					inFlight.current = null;
					if (mountedRef.current) setRunning(false);
				}
			}
		}, delay);

		return () => {
			disposed = true;
			clearTimeout(timer);
		};
	}, [
		matchId,
		enabled,
		actor,
		state,
		turn?.number,
		turn?.currentPlayerId,
		speedMultiplier,
		numericDelay,
		profile,
		bame,
		...(options.deps ?? []),
	]);

	return { running, error, clearError: () => setError(null) };
}

export interface UseLocalSessionOptions<TSeat extends { id: string }> {
	initialSeats: TSeat[] | (() => TSeat[]);
	initialActiveSeat: string;
	maxPlayers?: number;
}

/**
 * Manage screen navigation, active hot-seat control, and seat edits for a
 * local lobby-to-match session.
 */
export function useLocalSession<TSeat extends { id: string }>(
	options: UseLocalSessionOptions<TSeat>,
) {
	const [screen, setScreen] = useState<'lobby' | 'game'>('lobby');
	const [seats, setSeats] = useState<TSeat[]>(options.initialSeats);
	const [activeSeat, setActiveSeat] = useState(options.initialActiveSeat);

	function startGame(nextActiveSeat = options.initialActiveSeat) {
		setActiveSeat(nextActiveSeat);
		setScreen('game');
	}

	function leaveToLobby() {
		setScreen('lobby');
	}

	function addSeat(createSeat: (current: readonly TSeat[]) => TSeat | null) {
		setSeats((current) => {
			if (
				options.maxPlayers !== undefined &&
				current.length >= options.maxPlayers
			) {
				return current;
			}
			const created = createSeat(current);
			return created ? [...current, created] : current;
		});
	}

	function removeSeat(id: string) {
		setSeats((current) => current.filter((seat) => seat.id !== id));
	}

	function updateSeat(id: string, patch: Partial<TSeat>) {
		setSeats((current) =>
			current.map((seat) => (seat.id === id ? { ...seat, ...patch } : seat)),
		);
	}

	return {
		screen,
		setScreen,
		seats,
		setSeats,
		activeSeat,
		setActiveSeat,
		startGame,
		leaveToLobby,
		addSeat,
		removeSeat,
		updateSeat,
	};
}
