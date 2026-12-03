import type { PresenceStatus } from '@bame/core';
import {
	createPresenceStore,
	type PartialKeys,
	type PresenceStoreOptions,
} from '@bame/vanilla';
import { useBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

export type UsePresenceOptions = PartialKeys<
	Omit<PresenceStoreOptions, 'scope'>,
	'userId'
>;

/**
 * Publish heartbeat presence updates for the active user and return a live
 * `userId -> PresenceStatus` map for the current room/scope.
 */
export const usePresence = (
	scope: string | null | undefined,
	{
		userId: explicitUserId,
		enabled = true,
		heartbeatMs,
		playerIds,
	}: UsePresenceOptions = {},
): Record<string, PresenceStatus> => {
	const { bame, userId: contextUserId } = useBame();
	const userId = explicitUserId ?? contextUserId;
	const resolvedScope = scope ?? null;
	const playerIdsKey = playerIds ? playerIds.join('\0') : '';

	const { snapshot } = useVanillaStore(
		() =>
			createPresenceStore(bame, {
				userId,
				scope: resolvedScope,
				enabled,
				heartbeatMs,
				playerIds,
			}),
		[bame],
		(store) =>
			store.update({
				userId,
				scope: resolvedScope,
				enabled,
				heartbeatMs,
				playerIds,
			}),
		[userId, resolvedScope, enabled, heartbeatMs, playerIdsKey],
	);

	return snapshot;
};
