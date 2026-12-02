// @vitest-environment happy-dom

import { createBame, type GameNotification } from '@bame/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNotificationsStore } from './notifications.js';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('createNotificationsStore', () => {
	it('deduplicates deliveries, clears on identity switch, and restores document.title', async () => {
		document.title = 'Game';
		const bame = createBame({ games: [] });
		const store = createNotificationsStore(bame, {
			userId: 'a',
			updateDocumentTitle: true,
		});

		try {
			const event = { id: 'private-a' } as GameNotification;
			await bame.realtime.publish('user:a:notifications', event);
			await bame.realtime.publish('user:a:notifications', event);

			expect(store.getSnapshot().notifications).toHaveLength(1);
			expect(document.title).toBe('(1) Game');

			store.update({ userId: 'b', updateDocumentTitle: true });
			expect(store.getSnapshot().notifications).toEqual([]);
			expect(document.title).toBe('Game');

			await bame.realtime.publish('user:b:notifications', {
				id: 'b',
			} as GameNotification);
			expect(document.title).toBe('(1) Game');
		} finally {
			store.destroy();
		}
		expect(document.title).toBe('Game');
	});

	it('does not request permission on init, and formats native notifications after explicit request', async () => {
		let permission: NotificationPermission = 'default';
		const requestPermission = vi.fn(async () => {
			permission = 'granted';
			return permission;
		});
		const native = vi.fn();
		vi.stubGlobal(
			'Notification',
			class {
				static get permission() {
					return permission;
				}
				static requestPermission = requestPermission;
				constructor(title: string, options: NotificationOptions) {
					native(title, options);
				}
			},
		);

		const bame = createBame({ games: [] });
		const store = createNotificationsStore(bame, {
			userId: 'a',
			browserNotifications: true,
			formatNotification: () => ({ title: 'Localized', body: 'Human text' }),
		});

		try {
			expect(requestPermission).not.toHaveBeenCalled();
			await store.requestPermission();
			await bame.realtime.publish('user:a:notifications', {
				id: 'n',
				game: 'g',
				message: 'CODE',
			} as GameNotification);
			expect(native).toHaveBeenCalledWith('Localized', { body: 'Human text' });
		} finally {
			store.destroy();
		}
	});
});
