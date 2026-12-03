import { createListenerSet, type ReadableStore } from './internal.js';

export interface CopyToClipboardOptions {
	/** Optional CSS class applied to the temporary fallback `<textarea>`. */
	fallbackClassName?: string;
}

/**
 * Copy text using `navigator.clipboard.writeText` when available, falling back
 * to a temporary read-only `<textarea>` + `execCommand('copy')` while restoring focus.
 */
export async function copyToClipboard(
	text: string,
	options: CopyToClipboardOptions = {},
): Promise<void> {
	if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return;
		} catch {
			// Fall back to execCommand when clipboard permissions deny writeText.
		}
	}
	if (typeof document === 'undefined') {
		throw new Error('Clipboard unavailable');
	}
	const input = document.createElement('textarea');
	input.value = text;
	input.setAttribute('readonly', '');
	if (options.fallbackClassName) {
		input.className = options.fallbackClassName;
	} else {
		input.style.position = 'fixed';
		input.style.opacity = '0';
		input.style.pointerEvents = 'none';
	}
	const previous = document.activeElement as HTMLElement | null;
	document.body.appendChild(input);
	try {
		input.select();
		if (!document.execCommand('copy')) {
			throw new Error('Clipboard unavailable');
		}
	} finally {
		input.remove();
		previous?.focus?.({ preventScroll: true });
	}
}

export interface ClipboardStoreOptions extends CopyToClipboardOptions {
	resetMs?: number;
	onCopied?: (text: string) => void;
	onError?: (error: unknown) => void;
}

export interface ClipboardSnapshot {
	copied: boolean;
	copying: boolean;
}

export interface ClipboardStore extends ReadableStore<ClipboardSnapshot> {
	copy(text: string): Promise<boolean>;
	updateOptions(options: ClipboardStoreOptions): void;
}

/**
 * Framework-agnostic async clipboard store with deduplication and timed `copied` reset.
 */
export function createClipboardStore(
	initialOptions: ClipboardStoreOptions = {},
): ClipboardStore {
	let options = { ...initialOptions };
	let copied = false;
	let copying = false;
	let pending = false;
	let disposed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const getSnapshot = (): ClipboardSnapshot => ({ copied, copying });
	const emitter = createListenerSet(getSnapshot);

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		updateOptions(next: ClipboardStoreOptions) {
			options = { ...next };
		},
		async copy(text: string): Promise<boolean> {
			if (pending) return false;
			pending = true;
			copying = true;
			emitter.emit();
			try {
				await copyToClipboard(text, {
					fallbackClassName: options.fallbackClassName,
				});
				if (disposed) return true;
				copied = true;
				options.onCopied?.(text);
				clearTimeout(timer);
				timer = setTimeout(() => {
					if (!disposed) {
						copied = false;
						emitter.emit();
					}
				}, options.resetMs ?? 2000);
				emitter.emit();
				return true;
			} catch (error) {
				if (!disposed) options.onError?.(error);
				return false;
			} finally {
				pending = false;
				if (!disposed) {
					copying = false;
					emitter.emit();
				}
			}
		},
		destroy() {
			disposed = true;
			clearTimeout(timer);
			emitter.clear();
		},
	};
}

/** Read a boolean stored in `localStorage` as `'on' | 'off'`. */
export function readStoredBoolean(key: string, defaultValue = true): boolean {
	const decode = (raw: string | null) =>
		defaultValue ? raw !== 'off' : raw === 'on';
	try {
		return typeof localStorage !== 'undefined'
			? decode(localStorage.getItem(key))
			: defaultValue;
	} catch {
		return defaultValue;
	}
}

/**
 * Write a boolean to `localStorage` as `'on' | 'off'`. Returns `false` when
 * storage is unavailable or blocked, so callers can keep an in-memory value.
 */
export function writeStoredBoolean(key: string, next: boolean): boolean {
	try {
		if (typeof localStorage === 'undefined') return false;
		localStorage.setItem(key, next ? 'on' : 'off');
		return true;
	} catch {
		return false;
	}
}

/**
 * Add `handler` for each of `events` on `target` and return the matching
 * cleanup. A missing target (server rendering) makes both no-ops.
 */
export function listen<TEvent extends Event = Event>(
	target: EventTarget | undefined,
	events: string | readonly string[],
	handler: (event: TEvent) => void,
): () => void {
	if (!target) return () => {};
	const types = typeof events === 'string' ? [events] : events;
	const listener = handler as EventListener;
	for (const type of types) target.addEventListener(type, listener);
	return () => {
		for (const type of types) target.removeEventListener(type, listener);
	};
}

/** `window` / `document` when running in a browser, `undefined` otherwise. */
export const browserWindow = (): Window | undefined =>
	typeof window === 'undefined' ? undefined : window;
export const browserDocument = (): Document | undefined =>
	typeof document === 'undefined' ? undefined : document;

/** Subscribe to cross-tab `storage` updates for a boolean key. */
export function subscribeStoredBoolean(
	key: string,
	defaultValue: boolean,
	onChange: (next: boolean) => void,
): () => void {
	const decode = (raw: string | null) =>
		defaultValue ? raw !== 'off' : raw === 'on';
	return listen<StorageEvent>(browserWindow(), 'storage', (event) => {
		if (
			typeof localStorage !== 'undefined' &&
			event.storageArea === localStorage &&
			(event.key === key || event.key === null)
		)
			onChange(decode(event.newValue));
	});
}

export interface StoredBooleanSnapshot {
	value: boolean;
}

export interface StoredBooleanStore
	extends ReadableStore<StoredBooleanSnapshot> {
	setValue(next: boolean | ((prev: boolean) => boolean)): void;
	update(key: string, defaultValue?: boolean): void;
}

/**
 * Reactive cross-tab boolean store synced with `localStorage`.
 */
export function createStoredBooleanStore(
	initialKey: string,
	initialDefault = false,
): StoredBooleanStore {
	let key = initialKey;
	let defaultValue = initialDefault;
	let value = readStoredBoolean(key, defaultValue);
	let unsubStorage: (() => void) | undefined;

	const buildSnapshot = (): StoredBooleanSnapshot => ({ value });
	const emitter = createListenerSet(buildSnapshot);

	const bind = () => {
		unsubStorage?.();
		value = readStoredBoolean(key, defaultValue);
		unsubStorage = subscribeStoredBoolean(key, defaultValue, (next) => {
			if (value === next) return;
			value = next;
			emitter.emit();
		});
		emitter.emit();
	};

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		setValue(next) {
			const resolved = typeof next === 'function' ? next(value) : next;
			writeStoredBoolean(key, resolved);
			if (value !== resolved) {
				value = resolved;
				emitter.emit();
			}
		},
		update(nextKey: string, nextDefault = false) {
			if (nextKey === key && nextDefault === defaultValue) return;
			key = nextKey;
			defaultValue = nextDefault;
			bind();
		},
		destroy() {
			unsubStorage?.();
			emitter.clear();
		},
	};
}

export interface ScreenWakeLockSentinel {
	readonly released: boolean;
	release(): Promise<void>;
	addEventListener?(type: 'release', listener: () => void): void;
	removeEventListener?(type: 'release', listener: () => void): void;
}

interface NavigatorWithWakeLock {
	wakeLock?: {
		request(type: 'screen'): Promise<ScreenWakeLockSentinel>;
	};
}

export const KEEP_AWAKE_STORAGE_KEY = 'bame:keepAwake';

let keepAwakeMemoryOverride: boolean | null = null;
const keepAwakeListeners = new Set<() => void>();

function notifyKeepAwakeListeners(): void {
	for (const listener of keepAwakeListeners) {
		listener();
	}
}

export function isWakeLockSupported(): boolean {
	return (
		typeof navigator !== 'undefined' &&
		typeof (navigator as NavigatorWithWakeLock).wakeLock?.request === 'function'
	);
}

export function readKeepAwakePreference(): boolean {
	return (
		keepAwakeMemoryOverride ?? readStoredBoolean(KEEP_AWAKE_STORAGE_KEY, true)
	);
}

export function setKeepAwakePreference(enabled: boolean): void {
	// Blocked or missing storage keeps the choice in memory for this tab.
	keepAwakeMemoryOverride = writeStoredBoolean(KEEP_AWAKE_STORAGE_KEY, enabled)
		? null
		: enabled;
	notifyKeepAwakeListeners();
}

export interface KeepAwakeSnapshot {
	enabled: boolean;
	supported: boolean;
}

export function createKeepAwakeStore(): ReadableStore<KeepAwakeSnapshot> & {
	setEnabled(enabled: boolean): void;
} {
	const getSnapshot = (): KeepAwakeSnapshot => ({
		enabled: readKeepAwakePreference(),
		supported: isWakeLockSupported(),
	});
	const emitter = createListenerSet(getSnapshot);
	const sync = () => emitter.emit();
	keepAwakeListeners.add(sync);

	const removeStorageListener = subscribeStoredBoolean(
		KEEP_AWAKE_STORAGE_KEY,
		true,
		() => {
			keepAwakeMemoryOverride = null;
			emitter.emit();
		},
	);

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		setEnabled: setKeepAwakePreference,
		destroy() {
			keepAwakeListeners.delete(sync);
			removeStorageListener();
			emitter.clear();
		},
	};
}

export interface WakeLockSnapshot {
	supported: boolean;
	active: boolean;
}

export interface WakeLockController extends ReadableStore<WakeLockSnapshot> {
	setEnabled(enabled: boolean): void;
}

/**
 * Framework-agnostic Screen Wake Lock controller managing acquisition,
 * visibility re-acquisition, and clean release.
 */
export function createWakeLockController(
	initialEnabled = true,
): WakeLockController {
	let enabled = initialEnabled;
	let active = false;
	let disposed = false;
	let requesting = false;
	let sentinel: ScreenWakeLockSentinel | null = null;
	let cleanupBinding: (() => void) | undefined;

	const getSnapshot = (): WakeLockSnapshot => ({
		supported: isWakeLockSupported(),
		active,
	});
	const emitter = createListenerSet(getSnapshot);

	const setActive = (next: boolean) => {
		if (active === next) return;
		active = next;
		emitter.emit();
	};

	const onRelease = () => {
		if (sentinel) {
			sentinel.removeEventListener?.('release', onRelease);
			sentinel = null;
		}
		if (!disposed) setActive(false);
	};

	const releaseCurrent = () => {
		cleanupBinding?.();
		cleanupBinding = undefined;
		if (sentinel) {
			sentinel.removeEventListener?.('release', onRelease);
			if (!sentinel.released) {
				void sentinel.release().catch(() => {});
			}
			sentinel = null;
		}
		setActive(false);
	};

	const bind = () => {
		releaseCurrent();
		if (
			disposed ||
			!enabled ||
			!isWakeLockSupported() ||
			typeof document === 'undefined'
		) {
			return;
		}

		let bindingDisposed = false;

		const acquire = async () => {
			if (
				disposed ||
				bindingDisposed ||
				requesting ||
				(sentinel && !sentinel.released) ||
				document.visibilityState !== 'visible'
			) {
				return;
			}
			const wakeLock = (navigator as NavigatorWithWakeLock).wakeLock;
			if (typeof wakeLock?.request !== 'function') return;

			requesting = true;
			try {
				const acquired = await wakeLock.request('screen');
				requesting = false;
				if (disposed || bindingDisposed) {
					void acquired.release().catch(() => {});
					return;
				}
				sentinel = acquired;
				acquired.addEventListener?.('release', onRelease);
				setActive(!acquired.released);
			} catch {
				requesting = false;
				if (!disposed && !bindingDisposed) setActive(false);
			}
		};

		const onVisibilityChange = () => {
			if (document.visibilityState === 'visible') {
				void acquire();
			}
		};

		const stopListening = listen(
			browserDocument(),
			'visibilitychange',
			onVisibilityChange,
		);
		cleanupBinding = () => {
			bindingDisposed = true;
			stopListening();
		};
		void acquire();
	};

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		setEnabled(next: boolean) {
			if (enabled === next) return;
			enabled = next;
			bind();
		},
		destroy() {
			disposed = true;
			releaseCurrent();
			emitter.clear();
		},
	};
}
