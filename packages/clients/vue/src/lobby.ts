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
import { type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef, snapshotRefs, type WithRefs } from './bind.js';
import { useBame } from './provider.js';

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

export type UseLobbyOptions<TConfig = unknown> = WithRefs<
	PartialKeys<Omit<CreateLobbyStoreOptions<TConfig>, 'lobbyId'>, 'userId'>,
	'userId' | 'subscribe'
>;

/**
 * Subscribe to and control a Bame game lobby in Vue 3.
 */
export function useLobby<TConfig = unknown>(
	lobbyId?: MaybeRefOrGetter<string | null | undefined>,
	options: UseLobbyOptions<TConfig> = {},
) {
	const { bame, userId: ctxUserId } = useBame();
	const resolvedUserId = () => toValue(options.userId) ?? ctxUserId.value;
	const resolvedLobbyId = () => toValue(lobbyId) ?? null;
	const resolvedSubscribe = () => toValue(options.subscribe) ?? true;

	const store = createLobbyStore<TConfig>(bame, {
		userId: resolvedUserId(),
		lobbyId: resolvedLobbyId(),
		initialLobby: options.initialLobby ?? null,
		subscribe: resolvedSubscribe(),
		pollIntervalMs: options.pollIntervalMs,
	});
	const snap = bindStoreRef(store);

	watch([resolvedLobbyId, resolvedUserId], ([nextId, nextUser]) => {
		store.setScope(nextId, nextUser);
	});

	watch(resolvedSubscribe, (nextSubscribe) => {
		store.setOptions({ subscribe: nextSubscribe });
	});

	return {
		...snapshotRefs(snap),
		create: store.create,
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
}

export type UseLobbySessionOptions<TConfig = unknown> = WithRefs<
	PartialKeys<CreateLobbySessionStoreOptions<TConfig>, 'userId'>,
	'userId'
>;

/**
 * Headless Vue 3 session controller for waiting-room <-> match transitions.
 */
export function useLobbySession<TConfig = unknown>(
	initialLobby: Lobby<TConfig>,
	options: UseLobbySessionOptions<TConfig> = {},
) {
	const { bame, userId: ctxUserId } = useBame();
	const resolvedUserId = () => toValue(options.userId) ?? ctxUserId.value;

	const store = createLobbySessionStore<TConfig>(bame, initialLobby, {
		userId: resolvedUserId(),
		onClose: options.onClose,
		onMatchEntered: options.onMatchEntered,
		initialScreen: options.initialScreen,
		pollIntervalMs: options.pollIntervalMs,
	});
	const snap = bindStoreRef(store);

	watch(resolvedUserId, (nextUser) => {
		store.setUserId(nextUser);
	});

	return {
		...snapshotRefs(snap),
		startMatch: store.startMatch,
		leaveOrClose: store.leaveOrClose,
		kickPlayer: store.kickPlayer,
		updateConfig: store.updateConfig,
		prepareRematch: store.prepareRematch,
		returnToLobby: store.returnToLobby,
		resumeMatch: store.resumeMatch,
	};
}
