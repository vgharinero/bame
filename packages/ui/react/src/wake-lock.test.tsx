// @vitest-environment happy-dom

import {
	createBame,
	defineGame,
	type MoveContext,
	type SetupContext,
} from '@bame/core';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BameProvider, useMatch } from './hooks.js';
import {
	KEEP_AWAKE_STORAGE_KEY,
	type ScreenWakeLockSentinel,
	setKeepAwakePreference,
	useKeepAwake,
	useWakeLock,
} from './wake-lock.js';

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

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

interface FakeSentinel extends ScreenWakeLockSentinel {
	emitRelease: () => void;
	releaseSpy: ReturnType<typeof vi.fn>;
}

function createFakeSentinel(): FakeSentinel {
	const releaseListeners = new Set<() => void>();
	let released = false;
	const releaseSpy = vi.fn(async () => {
		if (released) return;
		released = true;
		for (const listener of [...releaseListeners]) {
			listener();
		}
	});
	return {
		get released() {
			return released;
		},
		release: releaseSpy,
		releaseSpy,
		addEventListener(type, listener) {
			if (type === 'release') releaseListeners.add(listener);
		},
		removeEventListener(type, listener) {
			if (type === 'release') releaseListeners.delete(listener);
		},
		emitRelease() {
			released = true;
			for (const listener of [...releaseListeners]) {
				listener();
			}
		},
	};
}

function installWakeLockMock(impl?: () => Promise<ScreenWakeLockSentinel>) {
	const sentinels: FakeSentinel[] = [];
	const request = vi.fn(
		impl ??
			(async () => {
				const s = createFakeSentinel();
				sentinels.push(s);
				return s;
			}),
	);
	Object.defineProperty(navigator, 'wakeLock', {
		configurable: true,
		writable: true,
		value: { request },
	});
	return { request, sentinels };
}

function setDocumentVisibility(state: DocumentVisibilityState) {
	Object.defineProperty(document, 'visibilityState', {
		configurable: true,
		value: state,
	});
}

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
	localStorage.clear();
	setKeepAwakePreference(true);
	localStorage.clear();
	delete (navigator as { wakeLock?: unknown }).wakeLock;
	setDocumentVisibility('visible');
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('useWakeLock', () => {
	it('acquires on mount when enabled and visible, and releases on unmount', async () => {
		const { request, sentinels } = installWakeLockMock();
		let latest!: ReturnType<typeof useWakeLock>;
		function Probe({ enabled }: { enabled: boolean }) {
			latest = useWakeLock(enabled);
			return <span>{String(latest.active)}</span>;
		}
		const screen = await render(<Probe enabled />);
		expect(request).toHaveBeenCalledTimes(1);
		expect(request).toHaveBeenCalledWith('screen');
		expect(latest.supported).toBe(true);
		expect(latest.active).toBe(true);
		expect(screen.textContent).toBe('true');

		await cleanups.pop()?.();
		expect(sentinels[0].releaseSpy).toHaveBeenCalledTimes(1);
	});

	it('releases an in-flight sentinel if unmounted before request resolves', async () => {
		const pending = deferred<ScreenWakeLockSentinel>();
		const { request } = installWakeLockMock(() => pending.promise);
		function Probe() {
			useWakeLock(true);
			return null;
		}
		await render(<Probe />);
		expect(request).toHaveBeenCalledTimes(1);

		await cleanups.pop()?.();

		const lateSentinel = createFakeSentinel();
		await act(async () => {
			pending.resolve(lateSentinel);
			await pending.promise;
		});
		expect(lateSentinel.releaseSpy).toHaveBeenCalledTimes(1);
	});

	it('re-acquires on visibilitychange back to visible after release', async () => {
		const { request, sentinels } = installWakeLockMock();
		let latest!: ReturnType<typeof useWakeLock>;
		function Probe() {
			latest = useWakeLock(true);
			return <span>{String(latest.active)}</span>;
		}
		await render(<Probe />);
		expect(request).toHaveBeenCalledTimes(1);
		expect(latest.active).toBe(true);

		await act(async () => {
			setDocumentVisibility('hidden');
			sentinels[0].emitRelease();
		});
		expect(latest.active).toBe(false);

		await act(async () => {
			setDocumentVisibility('visible');
			document.dispatchEvent(new Event('visibilitychange'));
		});
		expect(request).toHaveBeenCalledTimes(2);
		expect(latest.active).toBe(true);
	});

	it('fails silently when wakeLock.request rejects', async () => {
		const { request } = installWakeLockMock(async () => {
			throw new DOMException('Low battery', 'NotAllowedError');
		});
		let latest!: ReturnType<typeof useWakeLock>;
		function Probe() {
			latest = useWakeLock(true);
			return <span>{String(latest.active)}</span>;
		}
		await render(<Probe />);
		expect(request).toHaveBeenCalledTimes(1);
		expect(latest.supported).toBe(true);
		expect(latest.active).toBe(false);
	});

	it('is a no-op when navigator.wakeLock is unsupported', async () => {
		let latest!: ReturnType<typeof useWakeLock>;
		function Probe() {
			latest = useWakeLock(true);
			return <span>{String(latest.supported)}</span>;
		}
		const screen = await render(<Probe />);
		expect(latest.supported).toBe(false);
		expect(latest.active).toBe(false);
		expect(screen.textContent).toBe('false');
	});
});

describe('useKeepAwake', () => {
	it('defaults to true, persists to localStorage, and syncs across hook instances', async () => {
		installWakeLockMock();
		let first!: ReturnType<typeof useKeepAwake>;
		let second!: ReturnType<typeof useKeepAwake>;
		function ProbeA() {
			first = useKeepAwake();
			return <span>{String(first.enabled)}</span>;
		}
		function ProbeB() {
			second = useKeepAwake();
			return <span>{String(second.enabled)}</span>;
		}
		const screen = await render(
			<>
				<ProbeA />
				<ProbeB />
			</>,
		);
		expect(first.enabled).toBe(true);
		expect(second.enabled).toBe(true);
		expect(first.supported).toBe(true);

		await act(async () => {
			first.setEnabled(false);
		});
		expect(localStorage.getItem(KEEP_AWAKE_STORAGE_KEY)).toBe('off');
		expect(first.enabled).toBe(false);
		expect(second.enabled).toBe(false);
		expect(screen.textContent).toBe('falsefalse');

		await act(async () => {
			localStorage.setItem(KEEP_AWAKE_STORAGE_KEY, 'on');
			window.dispatchEvent(
				new StorageEvent('storage', {
					storageArea: localStorage,
					key: KEEP_AWAKE_STORAGE_KEY,
					newValue: 'on',
				}),
			);
		});
		expect(first.enabled).toBe(true);
		expect(second.enabled).toBe(true);
	});

	it('still updates in memory when localStorage.setItem throws', async () => {
		installWakeLockMock();
		let latest!: ReturnType<typeof useKeepAwake>;
		function Probe() {
			latest = useKeepAwake();
			return <span>{String(latest.enabled)}</span>;
		}
		await render(<Probe />);
		expect(latest.enabled).toBe(true);

		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('QuotaExceededError');
		});
		await act(async () => {
			latest.setEnabled(false);
		});
		expect(latest.enabled).toBe(false);
	});
});

describe('useMatch wake lock integration', () => {
	type Counter = { count: number };
	function setupCounter(_context: SetupContext): Counter {
		return { count: 0 };
	}
	function increment({ state }: MoveContext<Counter>) {
		state.count++;
	}
	const counterGame = defineGame({
		name: 'wake-lock-counter',
		players: 2,
		setup: setupCounter,
		moves: { increment },
	});

	it('acquires during active match, toggles with preference, and releases on finish', async () => {
		const { request, sentinels } = installWakeLockMock();
		const api = createBame({ games: [counterGame] });
		const lobby = await api.lobbies.create({
			userId: 'one',
			game: counterGame.name,
		});
		await api.lobbies.join({ userId: 'two', lobbyId: lobby.id });
		const match = await api.lobbies.start({
			userId: 'one',
			lobbyId: lobby.id,
		});

		let forfeitMatch!: () => Promise<unknown>;
		function Probe() {
			const { status, forfeit } = useMatch(counterGame, match.id);
			forfeitMatch = forfeit;
			return <span>{status}</span>;
		}
		await render(
			<BameProvider bame={api} userId="one">
				<Probe />
			</BameProvider>,
		);

		expect(request).toHaveBeenCalledTimes(1);
		expect(sentinels[0].released).toBe(false);

		await act(async () => {
			setKeepAwakePreference(false);
		});
		expect(sentinels[0].releaseSpy).toHaveBeenCalledTimes(1);

		await act(async () => {
			setKeepAwakePreference(true);
		});
		expect(request).toHaveBeenCalledTimes(2);
		expect(sentinels[1].released).toBe(false);

		await act(async () => {
			await forfeitMatch();
		});
		expect(sentinels[1].releaseSpy).toHaveBeenCalledTimes(1);
	});

	it('respects explicit keepAwake: false option override', async () => {
		const { request } = installWakeLockMock();
		const api = createBame({ games: [counterGame] });
		const lobby = await api.lobbies.create({
			userId: 'one',
			game: counterGame.name,
		});
		await api.lobbies.join({ userId: 'two', lobbyId: lobby.id });
		const match = await api.lobbies.start({
			userId: 'one',
			lobbyId: lobby.id,
		});

		function Probe() {
			const { status } = useMatch(counterGame, match.id, { keepAwake: false });
			return <span>{status}</span>;
		}
		await render(
			<BameProvider bame={api} userId="one">
				<Probe />
			</BameProvider>,
		);

		expect(request).not.toHaveBeenCalled();
	});
});
