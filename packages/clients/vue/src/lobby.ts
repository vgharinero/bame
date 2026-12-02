import type { Lobby } from '@bame/core';
import {
	type CreateLobbySessionStoreOptions,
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
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef } from './bind.js';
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

export interface UseLobbyOptions<TConfig = unknown> {
	userId?: MaybeRefOrGetter<string | undefined>;
	subscribe?: MaybeRefOrGetter<boolean | undefined>;
	initialLobby?: Lobby<TConfig> | null;
	pollIntervalMs?: number | false;
}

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
		lobby: computed(() => snap.value.lobby),
		lobbyId: computed(() => snap.value.lobbyId),
		matchId: computed(() => snap.value.matchId),
		isHost: computed(() => snap.value.isHost),
		isReady: computed(() => snap.value.isReady),
		canStart: computed(() => snap.value.canStart),
		loading: computed(() => snap.value.loading),
		acting: computed(() => snap.value.acting),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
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
		refresh: store.refresh,
		reset: store.reset,
	};
}

export interface UseLobbySessionOptions<TConfig = unknown>
	extends Omit<CreateLobbySessionStoreOptions<TConfig>, 'userId'> {
	userId?: MaybeRefOrGetter<string | undefined>;
}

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
		lobby: computed(() => snap.value.lobby),
		view: computed(() => snap.value.view),
		canStart: computed(() => snap.value.canStart),
		acting: computed(() => snap.value.acting),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
		startMatch: store.startMatch,
		leaveOrClose: store.leaveOrClose,
		kickPlayer: store.kickPlayer,
		prepareRematch: store.prepareRematch,
		returnToLobby: store.returnToLobby,
		resumeMatch: store.resumeMatch,
	};
}
