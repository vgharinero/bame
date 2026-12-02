import {
	type ClipboardStoreOptions,
	type CopyToClipboardOptions,
	copyToClipboard,
	createClipboardStore,
	createKeepAwakeStore,
	createStoredBooleanStore,
	createWakeLockController,
	isWakeLockSupported,
	KEEP_AWAKE_STORAGE_KEY,
	readKeepAwakePreference,
	type ScreenWakeLockSentinel,
	setKeepAwakePreference,
} from '@bame/vanilla';
import { useCallback } from 'react';
import { useVanillaStore } from './use-store.js';

export {
	copyToClipboard,
	isWakeLockSupported,
	KEEP_AWAKE_STORAGE_KEY,
	readKeepAwakePreference,
	setKeepAwakePreference,
	type CopyToClipboardOptions,
	type ScreenWakeLockSentinel,
};

export type UseClipboardOptions = ClipboardStoreOptions;

/**
 * Copy text to the clipboard with feedback state backed by `@bame/vanilla`.
 */
export function useClipboard(options: UseClipboardOptions = {}) {
	const { store, snapshot } = useVanillaStore(
		() => createClipboardStore(options),
		[],
		(instance) => instance.updateOptions(options),
		[
			options.resetMs,
			options.fallbackClassName,
			options.onCopied,
			options.onError,
		],
	);

	return {
		copy: store.copy,
		copied: snapshot.copied,
		copying: snapshot.copying,
	};
}

/**
 * Sync a boolean preference with `localStorage` across components and browser tabs.
 */
export function useStoredBoolean(
	key: string,
	defaultValue = false,
): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
	const { store, snapshot } = useVanillaStore(
		() => createStoredBooleanStore(key, defaultValue),
		[],
		(instance) => instance.update(key, defaultValue),
		[key, defaultValue],
	);

	return [snapshot.value, store.setValue];
}

/**
 * Persist and read the user's "keep screen awake" preference (`localStorage`).
 */
export function useKeepAwake(): {
	enabled: boolean;
	setEnabled: (enabled: boolean) => void;
	toggle: () => void;
	supported: boolean;
} {
	const { store, snapshot } = useVanillaStore(() => createKeepAwakeStore(), []);

	const toggle = useCallback(
		() => store.setEnabled(!store.getSnapshot().enabled),
		[store],
	);

	return {
		enabled: snapshot.enabled,
		setEnabled: store.setEnabled,
		toggle,
		supported: snapshot.supported,
	};
}

/**
 * Hold an active `navigator.wakeLock` screen lock while `enabled` is true.
 */
export function useWakeLock(enabled = true): {
	supported: boolean;
	active: boolean;
} {
	const { snapshot } = useVanillaStore(
		() => createWakeLockController(enabled),
		[],
		(instance) => instance.setEnabled(enabled),
		[enabled],
	);

	return snapshot;
}
