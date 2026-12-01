// @vitest-environment happy-dom

import {
	BAME_APP_VERSION_GLOBAL,
	createBame,
	createBameClient,
	createBameHandler,
	defineGame,
} from '@bame/core';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BameProvider, useAppVersion } from './hooks.js';

const testGame = defineGame({
	name: 'react-version-test',
	players: 1,
	setup: () => ({ count: 0 }),
	moves: {
		inc: ({ state }) => {
			state.count += 1;
		},
	},
});

const cleanups: (() => Promise<void>)[] = [];
async function render(element: ReactNode) {
	(
		globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
	).IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement('div');
	document.body.appendChild(container);
	const root = createRoot(container);
	await act(async () => root.render(element));
	cleanups.push(async () => {
		await act(async () => root.unmount());
		container.remove();
	});
	return container;
}

const savedGlobal = (globalThis as Record<string, unknown>)[
	BAME_APP_VERSION_GLOBAL
];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
	if (savedGlobal === undefined) {
		delete (globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL];
	} else {
		(globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL] =
			savedGlobal;
	}
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('useAppVersion', () => {
	it('works in local-only createBame mode without network calls and exposes injected/provider version', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const bame = createBame({ games: [testGame] });
		let latest!: ReturnType<typeof useAppVersion>;

		function Probe() {
			latest = useAppVersion();
			return <span>{latest.label ?? 'none'}</span>;
		}

		const screen = await render(
			<BameProvider bame={bame} userId="Alice" appVersion="0.4.0+local12">
				<Probe />
			</BameProvider>,
		);

		expect(screen.textContent).toBe('v0.4.0 (local12)');
		expect(latest.buildId).toBe('0.4.0+local12');
		expect(latest.serverVersion).toBeNull();
		expect(latest.updateAvailable).toBe(false);

		const checked = await latest.checkForUpdate();
		expect(checked.updateAvailable).toBe(false);
		expect(checked.appVersion?.buildId).toBe('0.4.0+local12');
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('checks on mount, throttles visibility/focus checks, detects updates, and reloads', async () => {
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

		let hookResult!: ReturnType<typeof useAppVersion>;
		function Probe() {
			hookResult = useAppVersion({ throttleMs: 30_000 });
			return (
				<span data-update={String(hookResult.updateAvailable)}>
					{hookResult.label}:{hookResult.serverVersion?.buildId ?? 'none'}
				</span>
			);
		}

		const screen = await render(
			<BameProvider bame={client} userId="Alice" appVersion="0.1.0+v1aaaaa">
				<Probe />
			</BameProvider>,
		);

		// Mount triggers 1 version check
		expect(versionChecks).toBe(1);
		expect(screen.textContent).toBe('v0.1.0 (v1aaaaa):0.1.0+v1aaaaa');
		expect(hookResult.updateAvailable).toBe(false);

		// Rapid focus & visibility switches within 30s are throttled
		serverBuild = '0.2.0+v2bbbbb';
		await act(async () => {
			window.dispatchEvent(new Event('focus'));
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				value: 'visible',
			});
			document.dispatchEvent(new Event('visibilitychange'));
		});
		expect(versionChecks).toBe(1);
		expect(hookResult.updateAvailable).toBe(false);

		// After throttle window passes, focus triggers a fresh check and detects mismatch
		await act(async () => {
			vi.advanceTimersByTime(30_000);
			window.dispatchEvent(new Event('focus'));
		});
		expect(versionChecks).toBe(2);
		expect(hookResult.updateAvailable).toBe(true);
		expect(hookResult.serverVersion?.buildId).toBe('0.2.0+v2bbbbb');
		expect(screen.textContent).toBe('v0.1.0 (v1aaaaa):0.2.0+v2bbbbb');

		const reloadSpy = vi.fn();
		Object.defineProperty(window, 'location', {
			configurable: true,
			value: { ...window.location, reload: reloadSpy },
		});
		hookResult.reload();
		expect(reloadSpy).toHaveBeenCalledTimes(1);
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

		let latest!: ReturnType<typeof useAppVersion>;
		function Probe() {
			latest = useAppVersion({ checkOnMount: false, checkOnFocus: false });
			return <span>{String(latest.updateAvailable)}</span>;
		}

		const screen = await render(
			<BameProvider bame={client} userId="Alice">
				<Probe />
			</BameProvider>,
		);
		expect(screen.textContent).toBe('false');

		serverBuild = '0.1.1+next222';
		await act(async () => {
			await client.lobbies.list();
		});
		expect(screen.textContent).toBe('true');
		expect(latest.serverVersion?.buildId).toBe('0.1.1+next222');
	});
});
