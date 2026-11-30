import { useEffect, useState } from 'react';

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

let memoryOverride: boolean | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
	for (const listener of listeners) {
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
	if (memoryOverride !== null) return memoryOverride;
	if (typeof window === 'undefined') return true;
	try {
		return window.localStorage.getItem(KEEP_AWAKE_STORAGE_KEY) !== 'off';
	} catch {
		return true;
	}
}

export function setKeepAwakePreference(enabled: boolean): void {
	if (typeof window === 'undefined') {
		memoryOverride = enabled;
		notifyListeners();
		return;
	}
	try {
		window.localStorage.setItem(KEEP_AWAKE_STORAGE_KEY, enabled ? 'on' : 'off');
		memoryOverride = null;
	} catch {
		memoryOverride = enabled;
	}
	notifyListeners();
}

export function useKeepAwake(): {
	enabled: boolean;
	setEnabled: (enabled: boolean) => void;
	supported: boolean;
} {
	const [enabled, setEnabled] = useState<boolean>(readKeepAwakePreference);
	const supported = isWakeLockSupported();

	useEffect(() => {
		const sync = () => {
			setEnabled(readKeepAwakePreference());
		};
		listeners.add(sync);
		sync();

		if (typeof window === 'undefined') {
			return () => {
				listeners.delete(sync);
			};
		}

		const onStorage = (event: StorageEvent) => {
			if (
				event.storageArea === window.localStorage &&
				(event.key === KEEP_AWAKE_STORAGE_KEY || event.key === null)
			) {
				memoryOverride = null;
				sync();
			}
		};
		window.addEventListener('storage', onStorage);
		return () => {
			listeners.delete(sync);
			window.removeEventListener('storage', onStorage);
		};
	}, []);

	return {
		enabled,
		setEnabled: setKeepAwakePreference,
		supported,
	};
}

export function useWakeLock(enabled = true): {
	supported: boolean;
	active: boolean;
} {
	const [active, setActive] = useState(false);
	const supported = isWakeLockSupported();

	useEffect(() => {
		if (!enabled || !isWakeLockSupported() || typeof document === 'undefined') {
			setActive(false);
			return;
		}

		let disposed = false;
		let requesting = false;
		let sentinel: ScreenWakeLockSentinel | null = null;

		const onRelease = () => {
			if (sentinel) {
				sentinel.removeEventListener?.('release', onRelease);
				sentinel = null;
			}
			if (!disposed) {
				setActive(false);
			}
		};

		const acquire = async () => {
			if (
				disposed ||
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
				if (disposed) {
					void acquired.release().catch(() => {});
					return;
				}
				sentinel = acquired;
				acquired.addEventListener?.('release', onRelease);
				setActive(!acquired.released);
			} catch {
				requesting = false;
				if (!disposed) {
					setActive(false);
				}
			}
		};

		const onVisibilityChange = () => {
			if (document.visibilityState === 'visible') {
				void acquire();
			}
		};

		document.addEventListener('visibilitychange', onVisibilityChange);
		void acquire();

		return () => {
			disposed = true;
			document.removeEventListener('visibilitychange', onVisibilityChange);
			if (sentinel) {
				sentinel.removeEventListener?.('release', onRelease);
				if (!sentinel.released) {
					void sentinel.release().catch(() => {});
				}
				sentinel = null;
			}
			setActive(false);
		};
	}, [enabled]);

	return { supported, active };
}
