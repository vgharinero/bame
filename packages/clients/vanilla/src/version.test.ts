// @vitest-environment happy-dom

import {
	BAME_APP_VERSION_GLOBAL,
	createBame,
	createBameClient,
	createBameHandler,
	defineGame,
} from '@bame/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppVersionStore } from './version.js';

const testGame = defineGame({
	name: 'vanilla-version-test',
	players: 1,
	setup: () => ({ count: 0 }),
	moves: {
		inc: ({ state }) => {
			state.count += 1;
		},
	},
});

const savedGlobal = (globalThis as Record<string, unknown>)[
	BAME_APP_VERSION_GLOBAL
];

afterEach(() => {
	if (savedGlobal === undefined) {
		delete (globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL];
	} else {
		(globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL] =
			savedGlobal;
	}
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('createAppVersionStore', () => {
	it('works in local-only createBame mode without network calls and exposes configured version', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const bame = createBame({ games: [testGame] });
		const store = createAppVersionStore(bame, {
			appVersion: '0.4.0+local12',
		});

		try {
			const snap = store.getSnapshot();
			expect(snap.label).toBe('v0.4.0 (local12)');
			expect(snap.buildId).toBe('0.4.0+local12');
			expect(snap.serverVersion).toBeNull();
			expect(snap.updateAvailable).toBe(false);

			const checked = await store.checkForUpdate();
			expect(checked.updateAvailable).toBe(false);
			expect(checked.appVersion?.buildId).toBe('0.4.0+local12');
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			store.destroy();
		}
	});

	it('checks on init, throttles visibility/focus checks, detects updates, and reloads', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));

		const serverBame = createBame({ games: [testGame] });
		let serverBuild = '0.1.0+v1aaaaa';
		let versionChecks = 0;
		const fetchMock = vi.fn(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				if (String(input).includes('meta=version')) {
					versionChecks += 1;
				}
				const handler = createBameHandler(serverBame, {
					unsafeTrustClientIds: true,
					appVersion: serverBuild,
				});
				return handler.fetch(new Request(input, init));
			},
		);

		const client = createBameClient({
			url: 'http://localhost/api/bame',
			fetch: fetchMock,
		});
		const store = createAppVersionStore(client, {
			throttleMs: 30_000,
			appVersion: '0.1.0+v1aaaaa',
		});

		try {
			await vi.advanceTimersByTimeAsync(0);
			expect(versionChecks).toBe(1);
			expect(store.getSnapshot().serverVersion?.buildId).toBe('0.1.0+v1aaaaa');
			expect(store.getSnapshot().updateAvailable).toBe(false);

			serverBuild = '0.2.0+v2bbbbb';
			window.dispatchEvent(new Event('focus'));
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				value: 'visible',
			});
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(0);
			expect(versionChecks).toBe(1);
			expect(store.getSnapshot().updateAvailable).toBe(false);

			await vi.advanceTimersByTimeAsync(30_000);
			window.dispatchEvent(new Event('focus'));
			await vi.advanceTimersByTimeAsync(0);
			expect(versionChecks).toBe(2);
			expect(store.getSnapshot().updateAvailable).toBe(true);
			expect(store.getSnapshot().serverVersion?.buildId).toBe('0.2.0+v2bbbbb');

			const reloadSpy = vi.fn();
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: { ...window.location, reload: reloadSpy },
			});
			store.reload();
			expect(reloadSpy).toHaveBeenCalledTimes(1);
		} finally {
			store.destroy();
		}
	});

	it('updates reactively when an RPC response carries a new X-Bame-Version header', async () => {
		const serverBame = createBame({ games: [testGame] });
		let serverBuild = '0.1.0+init111';
		const client = createBameClient({
			url: 'http://localhost/api/bame',
			appVersion: '0.1.0+init111',
			fetch: (input, init) =>
				createBameHandler(serverBame, {
					unsafeTrustClientIds: true,
					appVersion: serverBuild,
				}).fetch(new Request(input, init)),
		});

		const store = createAppVersionStore(client, {
			checkOnMount: false,
			checkOnFocus: false,
		});

		try {
			expect(store.getSnapshot().updateAvailable).toBe(false);
			serverBuild = '0.1.1+next222';
			await client.lobbies.list();
			expect(store.getSnapshot().updateAvailable).toBe(true);
			expect(store.getSnapshot().serverVersion?.buildId).toBe('0.1.1+next222');
		} finally {
			store.destroy();
		}
	});
});
