import type { GameNotification } from '@bame/core';
import { createNotificationsStore } from '@bame/vanilla';
import { useBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

export interface UseNotificationsOptions<TData = unknown> {
	userId?: string;
	/** Show native alerts when permission is granted. Request permission from a user gesture. */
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
export const useNotifications = <TData = unknown>(
	options: UseNotificationsOptions<TData> = {},
) => {
	const { bame, userId: contextUserId } = useBame();
	const userId = options.userId ?? contextUserId;

	const { store, snapshot } = useVanillaStore(
		() =>
			createNotificationsStore<TData>(bame, {
				userId,
				browserNotifications: options.browserNotifications,
				updateDocumentTitle: options.updateDocumentTitle,
				formatNotification: options.formatNotification,
			}),
		[bame],
		(instance) =>
			instance.update({
				userId,
				browserNotifications: options.browserNotifications,
				updateDocumentTitle: options.updateDocumentTitle,
				formatNotification: options.formatNotification,
			}),
		[
			userId,
			options.browserNotifications,
			options.updateDocumentTitle,
			options.formatNotification,
		],
	);

	return {
		notifications: snapshot.notifications,
		latest: snapshot.latest,
		dismiss: store.dismiss,
		clear: store.clear,
		requestPermission: store.requestPermission,
	};
};
