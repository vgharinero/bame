import type { GameNotification } from '@bame/core';
import { createNotificationsStore } from '@bame/vanilla';
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef } from './bind.js';
import { useBame } from './provider.js';

export interface UseNotificationsOptions<TData = unknown> {
	userId?: MaybeRefOrGetter<string | undefined>;
	browserNotifications?: boolean;
	updateDocumentTitle?: boolean;
	formatNotification?: (notification: GameNotification<TData>) => {
		title: string;
		body: string;
	};
}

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

	const store = createNotificationsStore<TData>(bame, resolveOpts());
	const snap = bindStoreRef(store);

	watch(resolveOpts, (next) => {
		store.update(next);
	});

	return {
		notifications: computed(() => snap.value.notifications),
		latest: computed(() => snap.value.latest),
		dismiss: store.dismiss,
		clear: store.clear,
		requestPermission: store.requestPermission,
	};
}
