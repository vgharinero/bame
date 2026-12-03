import {
	createPresenceStore,
	type PartialKeys,
	type PresenceStoreOptions,
} from '@bame/vanilla';
import { type MaybeRefOrGetter, toValue } from 'vue';
import { bindOptionsStore, type WithRefs } from './bind.js';
import { useBame } from './provider.js';

export type UsePresenceOptions = WithRefs<
	PartialKeys<Omit<PresenceStoreOptions, 'scope'>, 'userId'>,
	'userId' | 'enabled' | 'playerIds'
>;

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

	return bindOptionsStore(
		(next) => createPresenceStore(bame, next),
		resolveOpts,
	).snap;
}
