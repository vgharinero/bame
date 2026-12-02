import type { BameRuntime, GameNotification, Unsubscribe } from '@bame/core';
import { createListenerSet, type ReadableStore } from './internal.js';

export interface NotificationsStoreOptions<TData = unknown> {
	userId: string;
	/** Show native alerts when permission is granted. Request permission from a user gesture. */
	browserNotifications?: boolean;
	updateDocumentTitle?: boolean;
	formatNotification?: (notification: GameNotification<TData>) => {
		title: string;
		body: string;
	};
}

export interface NotificationsSnapshot<TData = unknown> {
	notifications: GameNotification<TData>[];
	latest: GameNotification<TData> | null;
}

export interface NotificationsStore<TData = unknown>
	extends ReadableStore<NotificationsSnapshot<TData>> {
	dismiss(id: string): void;
	clear(): void;
	requestPermission(): Promise<NotificationPermission | 'unsupported'>;
	update(options: NotificationsStoreOptions<TData>): void;
}

/**
 * Framework-agnostic notifications store managing realtime delivery,
 * deduplication, optional browser `Notification` popups, and tab title counts.
 */
export function createNotificationsStore<TData = unknown>(
	bame: BameRuntime,
	initialOptions: NotificationsStoreOptions<TData>,
): NotificationsStore<TData> {
	let options = { ...initialOptions };
	let items: GameNotification<TData>[] = [];
	let disposed = false;
	let unsub: Unsubscribe | undefined;
	let appliedTitle: { base: string; value: string } | null = null;

	const getSnapshot = (): NotificationsSnapshot<TData> => ({
		notifications: items,
		latest: items[0] ?? null,
	});
	const emitter = createListenerSet(getSnapshot);

	const restoreTitle = () => {
		if (
			appliedTitle &&
			typeof document !== 'undefined' &&
			document.title === appliedTitle.value
		) {
			document.title = appliedTitle.base;
		}
		appliedTitle = null;
	};

	const syncTitle = () => {
		if (!options.updateDocumentTitle || typeof document === 'undefined') {
			restoreTitle();
			return;
		}
		const base =
			appliedTitle?.base ?? document.title.replace(/^\(\d+\)\s*/, '');
		const value = items.length ? `(${items.length}) ${base}` : base;
		document.title = value;
		appliedTitle = { base, value };
	};

	const bind = () => {
		unsub?.();
		unsub = undefined;
		items = [];
		syncTitle();
		emitter.emit();

		const userId = options.userId;
		if (disposed || !userId) return;

		let cancelled = false;
		const seen = new Set<string>();
		const off = bame.matches.subscribeNotifications<TData>(
			userId,
			(incoming) => {
				if (cancelled || disposed || seen.has(incoming.id)) return;
				seen.add(incoming.id);
				items = [incoming, ...items];
				syncTitle();
				emitter.emit();

				if (
					options.browserNotifications &&
					typeof window !== 'undefined' &&
					'Notification' in window &&
					window.Notification.permission === 'granted'
				) {
					const formatted = options.formatNotification?.(incoming) ?? {
						title: `Bame — ${incoming.game}`,
						body: incoming.message,
					};
					try {
						new window.Notification(formatted.title, { body: formatted.body });
					} catch {
						// Platform may require service-worker delivery.
					}
				}
			},
			{ userId },
		);

		unsub = () => {
			cancelled = true;
			off();
		};
	};

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		dismiss(id: string) {
			const next = items.filter((item) => item.id !== id);
			if (next.length === items.length) return;
			items = next;
			syncTitle();
			emitter.emit();
		},
		clear() {
			if (items.length === 0) return;
			items = [];
			syncTitle();
			emitter.emit();
		},
		async requestPermission(): Promise<NotificationPermission | 'unsupported'> {
			if (typeof window === 'undefined' || !('Notification' in window)) {
				return 'unsupported';
			}
			if (window.Notification.permission !== 'default') {
				return window.Notification.permission;
			}
			try {
				return await window.Notification.requestPermission();
			} catch {
				return window.Notification.permission;
			}
		},
		update(next: NotificationsStoreOptions<TData>) {
			const prevUser = options.userId;
			const prevTitle = Boolean(options.updateDocumentTitle);
			options = { ...next };
			if (prevUser !== next.userId) {
				bind();
			} else if (prevTitle !== Boolean(next.updateDocumentTitle)) {
				syncTitle();
			}
		},
		destroy() {
			disposed = true;
			unsub?.();
			restoreTitle();
			emitter.clear();
		},
	};
}
