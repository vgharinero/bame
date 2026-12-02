// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createClipboardStore,
	createKeepAwakeStore,
	createStoredBooleanStore,
	createWakeLockController,
	KEEP_AWAKE_STORAGE_KEY,
	type ScreenWakeLockSentinel,
	setKeepAwakePreference,
} from './browser.js';

interface FakeSentinel extends ScreenWakeLockSentinel {
	emitRelease: () => void;
	releaseSpy: ReturnType<typeof vi.fn>;
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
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

afterEach(() => {
	localStorage.clear();
	setKeepAwakePreference(true);
	localStorage.clear();
	delete (navigator as { wakeLock?: unknown }).wakeLock;
	setDocumentVisibility('visible');
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('createWakeLockController', () => {
	it('acquires when enabled and visible, re-acquires on visibilitychange, and releases on destroy', async () => {
		const { request, sentinels } = installWakeLockMock();
		const lock = createWakeLockController(true);

		await Promise.resolve();
		expect(request).toHaveBeenCalledWith('screen');
		expect(lock.getSnapshot()).toEqual({ supported: true, active: true });

		setDocumentVisibility('hidden');
		sentinels[0].emitRelease();
		expect(lock.getSnapshot().active).toBe(false);

		setDocumentVisibility('visible');
		document.dispatchEvent(new Event('visibilitychange'));
		await Promise.resolve();
		expect(request).toHaveBeenCalledTimes(2);
		expect(lock.getSnapshot().active).toBe(true);

		lock.destroy();
		expect(sentinels[1].releaseSpy).toHaveBeenCalledTimes(1);
	});

	it('releases in-flight sentinel if destroyed before resolve and tolerates rejection/unsupported', async () => {
		const pending = deferred<ScreenWakeLockSentinel>();
		installWakeLockMock(() => pending.promise);
		const lock = createWakeLockController(true);
		lock.destroy();

		const late = createFakeSentinel();
		pending.resolve(late);
		await pending.promise;
		await Promise.resolve();
		expect(late.releaseSpy).toHaveBeenCalledTimes(1);

		installWakeLockMock(async () => {
			throw new DOMException('Low battery', 'NotAllowedError');
		});
		const failed = createWakeLockController(true);
		await Promise.resolve();
		expect(failed.getSnapshot()).toEqual({ supported: true, active: false });
		failed.destroy();

		delete (navigator as { wakeLock?: unknown }).wakeLock;
		const unsupported = createWakeLockController(true);
		expect(unsupported.getSnapshot()).toEqual({
			supported: false,
			active: false,
		});
		unsupported.destroy();
	});
});

describe('keepAwake, storedBoolean, and clipboard stores', () => {
	it('persists keep-awake & boolean preferences across instances, storage events, and quota errors', () => {
		installWakeLockMock();
		const first = createKeepAwakeStore();
		const second = createKeepAwakeStore();

		try {
			expect(first.getSnapshot().enabled).toBe(true);
			expect(second.getSnapshot().enabled).toBe(true);
			first.setEnabled(false);
			expect(localStorage.getItem(KEEP_AWAKE_STORAGE_KEY)).toBe('off');
			expect(second.getSnapshot().enabled).toBe(false);

			localStorage.setItem(KEEP_AWAKE_STORAGE_KEY, 'on');
			window.dispatchEvent(
				new StorageEvent('storage', {
					storageArea: localStorage,
					key: KEEP_AWAKE_STORAGE_KEY,
					newValue: 'on',
				}),
			);
			expect(first.getSnapshot().enabled).toBe(true);

			vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
				throw new Error('QuotaExceededError');
			});
			first.setEnabled(false);
			expect(first.getSnapshot().enabled).toBe(false);
		} finally {
			first.destroy();
			second.destroy();
		}

		vi.restoreAllMocks();
		localStorage.clear();
		const pref = createStoredBooleanStore('test:notify', true);
		try {
			expect(pref.getSnapshot().value).toBe(true);
			pref.setValue(false);
			expect(localStorage.getItem('test:notify')).toBe('off');
			window.dispatchEvent(
				new StorageEvent('storage', {
					storageArea: localStorage,
					key: 'test:notify',
					newValue: 'on',
				}),
			);
			expect(pref.getSnapshot().value).toBe(true);
		} finally {
			pref.destroy();
		}
	});

	it('copies to clipboard and resets copied state after resetMs', async () => {
		vi.useFakeTimers();
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText },
		});

		const clipboard = createClipboardStore({ resetMs: 500 });
		try {
			expect(await clipboard.copy('hello')).toBe(true);
			expect(writeText).toHaveBeenCalledWith('hello');
			expect(clipboard.getSnapshot().copied).toBe(true);
			await vi.advanceTimersByTimeAsync(500);
			expect(clipboard.getSnapshot().copied).toBe(false);
		} finally {
			clipboard.destroy();
		}
	});
});
