import type { BameRuntime, UpdateProfileInput } from '@bame/core';
import {
	createLeaderboardStore,
	createProfileStore,
	createProfilesStore,
} from '@bame/vanilla';
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef } from './bind.js';
import { useBame, useOptionalBame } from './provider.js';

/**
 * Subscribe to a player's profile and stats in Vue 3.
 */
export function useProfile(
	targetUserId?: MaybeRefOrGetter<string | undefined>,
	gameName?: MaybeRefOrGetter<string | undefined>,
) {
	const { bame, userId: ctxUserId } = useBame();
	const resolvedUserId = () => toValue(targetUserId) ?? ctxUserId.value;
	const resolvedGameName = () => toValue(gameName);

	const store = createProfileStore(bame, resolvedUserId(), resolvedGameName());
	const snap = bindStoreRef(store);

	watch([resolvedUserId, resolvedGameName], ([nextUser, nextGame]) => {
		store.setUserId(nextUser, nextGame);
	});

	return {
		profile: computed(() => snap.value.profile),
		stats: computed(() => snap.value.stats),
		statsByGame: computed(() => snap.value.statsByGame),
		loading: computed(() => snap.value.loading),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
		updateProfile: (updates: UpdateProfileInput) =>
			store.updateProfile(updates),
	};
}

/**
 * Fetch and refresh the leaderboard profile list in Vue 3.
 */
export function useLeaderboard() {
	const { bame } = useBame();
	const store = createLeaderboardStore(bame);
	const snap = bindStoreRef(store);

	return {
		profiles: computed(() => snap.value.profiles),
		loading: computed(() => snap.value.loading),
		error: computed(() => snap.value.error),
		errorDetails: computed(() => snap.value.errorDetails),
		refresh: store.refresh,
	};
}

export interface UseProfilesOptions {
	runtime?: BameRuntime;
	pollIntervalMs?: number | false;
}

/**
 * Fetch and periodically poll public profile records for a list of user IDs.
 */
export function useProfiles(
	userIds: MaybeRefOrGetter<readonly string[]>,
	options: UseProfilesOptions = {},
) {
	const ctx = useOptionalBame();
	const runtime = options.runtime ?? ctx?.bame;
	if (!runtime) {
		throw new Error(
			'useProfiles() requires provideBame() or an explicit options.runtime',
		);
	}

	const store = createProfilesStore(runtime, toValue(userIds), options);
	const snap = bindStoreRef(store);

	watch(
		() => [...toValue(userIds)],
		(nextIds) => {
			store.update(nextIds, options);
		},
	);

	return snap;
}
