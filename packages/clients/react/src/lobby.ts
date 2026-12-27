import type { Lobby } from '@bame/core';
import {
	type CreateLobbySessionStoreOptions,
	type CreateLobbyStoreInput,
	type CreateLobbyStoreOptions,
	clearStoredLobbyId,
	createLobbySessionStore,
	createLobbyStore,
	type LobbySessionCloseReason,
	type LobbySessionView,
	type PartialKeys,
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

export type UseLobbyOptions<TConfig = unknown> = PartialKeys<
	Omit<CreateLobbyStoreOptions<TConfig>, 'lobbyId'>,
	'userId'
>;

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
		...snapshot,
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
		updateConfig: store.updateConfig,
		refresh: store.refresh,
		reset: store.reset,
	};
};

export type UseLobbySessionOptions = PartialKeys<
	Omit<CreateLobbySessionStoreOptions, '_initialLobbyType'>,
	'userId'
>;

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
		...snapshot,
		startMatch: store.startMatch,
		leaveOrClose: store.leaveOrClose,
		kickPlayer: store.kickPlayer,
		updateConfig: store.updateConfig,
		prepareRematch: store.prepareRematch,
		returnToLobby: store.returnToLobby,
		resumeMatch: store.resumeMatch,
	};
};
