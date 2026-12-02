import { createPresenceStore } from '@bame/vanilla';
import { type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef } from './bind.js';
import { useBame } from './provider.js';

export interface UsePresenceOptions {
	userId?: MaybeRefOrGetter<string | undefined>;
	enabled?: MaybeRefOrGetter<boolean | undefined>;
	heartbeatMs?: number;
	playerIds?: MaybeRefOrGetter<readonly string[] | undefined>;
}

/**
 * Publish heartbeat presence updates for the active user and return a reactive
 * `userId -> PresenceStatus` map for the current room/scope.
 */
export function usePresence(
	scope: MaybeRefOrGetter<string | null | undefined>,
	options: UsePresenceOptions = {},
) {
	const { bame, userId: ctxUserId } = useBame();
	const resolveOpts = () => ({
		userId: toValue(options.userId) ?? ctxUserId.value,
		scope: toValue(scope) ?? null,
		enabled: toValue(options.enabled) ?? true,
		heartbeatMs: options.heartbeatMs,
		playerIds: toValue(options.playerIds),
	});

	const store = createPresenceStore(bame, resolveOpts());
	const snap = bindStoreRef(store);

	watch(resolveOpts, (next) => {
		store.update(next);
	});

	return snap;
}
