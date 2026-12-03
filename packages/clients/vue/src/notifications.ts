import {
	createNotificationsStore,
	type NotificationsStoreOptions,
	type PartialKeys,
} from '@bame/vanilla';
import { toValue } from 'vue';
import { bindOptionsStore, snapshotRefs, type WithRefs } from './bind.js';
import { useBame } from './provider.js';

export type UseNotificationsOptions<TData = unknown> = WithRefs<
	PartialKeys<NotificationsStoreOptions<TData>, 'userId'>,
	'userId'
>;

/**
 * Subscribe to realtime notifications for the active user with deduplication,
 * optional browser Notification popups, and tab title unread counts.
 */
export function useNotifications<TData = unknown>(
	options: UseNotificationsOptions<TData> = {},
) {
	const { bame, userId: ctxUserId } = useBame();
	const resolveOpts = () => ({
		userId: toValue(options.userId) ?? ctxUserId.value,
		browserNotifications: options.browserNotifications,
		updateDocumentTitle: options.updateDocumentTitle,
		formatNotification: options.formatNotification,
	});

	const { store, snap } = bindOptionsStore(
		(next) => createNotificationsStore<TData>(bame, next),
		resolveOpts,
	);

	return {
		...snapshotRefs(snap),
		dismiss: store.dismiss,
		clear: store.clear,
		requestPermission: store.requestPermission,
	};
}
