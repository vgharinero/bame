import type { BameRuntime, UpdateProfileInput } from '@bame/core';
import {
	createLeaderboardStore,
	createProfileStore,
	createProfilesStore,
	type ProfilesStoreOptions,
} from '@bame/vanilla';
import { type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef, snapshotRefs } from './bind.js';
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
		...snapshotRefs(snap),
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
		...snapshotRefs(snap),
		refresh: store.refresh,
	};
}

export type UseProfilesOptions = Omit<ProfilesStoreOptions, 'runtime'> & {
	runtime?: BameRuntime;
};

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
