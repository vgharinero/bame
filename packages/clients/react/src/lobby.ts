import type { Lobby } from '@bame/core';
import {
	type CreateLobbyStoreInput,
	clearStoredLobbyId,
	createLobbySessionStore,
	createLobbyStore,
	type LobbySessionCloseReason,
	type LobbySessionView,
	readStoredLobbyId,
	resumeLobby,
	writeStoredLobbyId,
} from '@bame/vanilla';
import { useRef } from 'react';
import { useBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

export {
	clearStoredLobbyId,
	type LobbySessionCloseReason,
	type LobbySessionView,
	readStoredLobbyId,
	resumeLobby,
	writeStoredLobbyId,
};

export type LobbySessionScreen = LobbySessionView;

export type CreateLobbyHookInput<TConfig = unknown> =
	CreateLobbyStoreInput<TConfig>;

export interface UseLobbyOptions<TConfig = unknown> {
	userId?: string;
	subscribe?: boolean;
	initialLobby?: Lobby<TConfig> | null;
	pollIntervalMs?: number | false;
}

/**
 * Subscribe to and mutate an online game lobby via `@bame/vanilla`.
 */
export const useLobby = <TConfig = unknown>(
	lobbyId?: string | null,
	options: UseLobbyOptions<TConfig> = {},
) => {
	const { bame, userId: contextUserId } = useBame();
	const userId = options.userId ?? contextUserId;
	const subscribe = options.subscribe ?? true;

	const { store, snapshot } = useVanillaStore(
		() =>
			createLobbyStore<TConfig>(bame, {
				userId,
				lobbyId: lobbyId ?? null,
				initialLobby: options.initialLobby ?? null,
				subscribe,
				pollIntervalMs: options.pollIntervalMs,
			}),
		[bame],
		(instance) => {
			instance.setScope(lobbyId ?? null, userId);
			instance.setOptions({
				subscribe,
				pollIntervalMs: options.pollIntervalMs,
			});
		},
		[lobbyId, userId, subscribe, options.pollIntervalMs],
	);

	return {
		lobby: snapshot.lobby,
		lobbyId: snapshot.lobbyId,
		matchId: snapshot.matchId,
		isHost: snapshot.isHost,
		isReady: snapshot.isReady,
		canStart: snapshot.canStart,
		loading: snapshot.loading,
		acting: snapshot.acting,
		error: snapshot.error,
		errorDetails: snapshot.errorDetails,
		create: store.create as (
			input: CreateLobbyHookInput<TConfig>,
		) => Promise<Lobby<TConfig>>,
		join: store.join,
		joinByCode: store.joinByCode,
		setReady: store.setReady,
		toggleReady: store.toggleReady,
		start: store.start,
		leave: store.leave,
		close: store.close,
		kick: store.kick,
		rematch: store.rematch,
		refresh: store.refresh,
		reset: store.reset,
	};
};

export interface UseLobbySessionOptions {
	userId?: string;
	onClose?: (reason: LobbySessionCloseReason) => void;
	onMatchEntered?: (matchId: string) => void;
	initialScreen?: LobbySessionView;
	pollIntervalMs?: number | false;
}

/**
 * Manage waiting-room <-> active-match transitions for a joined online lobby.
 */
export const useLobbySession = <TConfig = unknown>(
	initialLobby: Lobby<TConfig>,
	options: UseLobbySessionOptions = {},
) => {
	const { bame, userId: contextUserId } = useBame();
	const userId = options.userId ?? contextUserId;
	const callbacksRef = useRef({
		onClose: options.onClose,
		onMatchEntered: options.onMatchEntered,
	});
	callbacksRef.current = {
		onClose: options.onClose,
		onMatchEntered: options.onMatchEntered,
	};

	const { store, snapshot } = useVanillaStore(
		() =>
			createLobbySessionStore<TConfig>(bame, initialLobby, {
				userId,
				initialScreen: options.initialScreen,
				pollIntervalMs: options.pollIntervalMs,
				onClose: (reason) => callbacksRef.current.onClose?.(reason),
				onMatchEntered: (matchId) =>
					callbacksRef.current.onMatchEntered?.(matchId),
			}),
		[bame, initialLobby.id],
		(instance) => instance.setUserId(userId),
		[userId],
	);

	return {
		lobby: snapshot.lobby,
		view: snapshot.view,
		canStart: snapshot.canStart,
		acting: snapshot.acting,
		error: snapshot.error,
		errorDetails: snapshot.errorDetails,
		startMatch: store.startMatch,
		leaveOrClose: store.leaveOrClose,
		kickPlayer: store.kickPlayer,
		prepareRematch: store.prepareRematch,
		returnToLobby: store.returnToLobby,
		resumeMatch: store.resumeMatch,
	};
};
