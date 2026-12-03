import type { BameRuntime, Profile } from '@bame/core';
import {
	createLeaderboardStore,
	createProfileStore,
	createProfilesStore,
	type ProfilesStoreOptions,
} from '@bame/vanilla';
import { useBame, useOptionalBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

/**
 * Subscribe to a player's profile and aggregated stats.
 */
export const useProfile = (targetUserId?: string, gameName?: string) => {
	const { bame, userId: contextUserId } = useBame();
	const userId = targetUserId ?? contextUserId;

	const { store, snapshot } = useVanillaStore(
		() => createProfileStore(bame, userId, gameName),
		[bame],
		(instance) => instance.setUserId(userId, gameName),
		[userId, gameName],
	);

	return {
		...snapshot,
		updateProfile: store.updateProfile,
	};
};

/**
 * Fetch and refresh the leaderboard profile list.
 */
export const useLeaderboard = () => {
	const { bame } = useBame();

	const { store, snapshot } = useVanillaStore(
		() => createLeaderboardStore(bame),
		[bame],
	);

	return {
		...snapshot,
		refresh: store.refresh,
	};
};

export type UseProfilesOptions = Omit<ProfilesStoreOptions, 'runtime'> & {
	runtime?: BameRuntime;
};

/**
 * Fetch and periodically poll public profile records for a list of user IDs.
 */
export const useProfiles = (
	userIds: readonly string[],
	options: UseProfilesOptions = {},
): Record<string, Profile> => {
	const ctx = useOptionalBame();
	const runtime = options.runtime ?? ctx?.bame;
	if (!runtime) {
		throw new Error(
			'useProfiles requires <BameProvider> or an explicit options.runtime',
		);
	}

	const idsKey = userIds.join('\0');
	const { snapshot } = useVanillaStore(
		() => createProfilesStore(runtime, userIds, options),
		[runtime],
		(instance) => instance.update(userIds, options),
		[idsKey, options.pollIntervalMs, runtime],
	);

	return snapshot;
};
