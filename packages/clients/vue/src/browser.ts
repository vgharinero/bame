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
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef } from './bind.js';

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
 * Copy text to the clipboard with reactive feedback state backed by `@bame/vanilla`.
 */
export function useClipboard(options: UseClipboardOptions = {}) {
	const store = createClipboardStore(options);
	const snap = bindStoreRef(store);

	return {
		copy: store.copy,
		copied: computed(() => snap.value.copied),
		copying: computed(() => snap.value.copying),
	};
}

/**
 * Sync a reactive boolean preference with `localStorage` across components and tabs.
 */
export function useStoredBoolean(
	key: MaybeRefOrGetter<string>,
	defaultValue: MaybeRefOrGetter<boolean> = false,
) {
	const store = createStoredBooleanStore(toValue(key), toValue(defaultValue));
	const snap = bindStoreRef(store);

	watch([() => toValue(key), () => toValue(defaultValue)], ([k, d]) => {
		store.update(k, d);
	});

	return [computed(() => snap.value.value), store.setValue] as const;
}

/**
 * Persist and reactively read the user's "keep screen awake" preference (`localStorage`).
 */
export function useKeepAwake() {
	const store = createKeepAwakeStore();
	const snap = bindStoreRef(store);

	return {
		enabled: computed(() => snap.value.enabled),
		setEnabled: store.setEnabled,
		toggle: () => store.setEnabled(!snap.value.enabled),
		supported: computed(() => snap.value.supported),
	};
}

/**
 * Hold an active `navigator.wakeLock` screen lock while `enabled` is true.
 */
export function useWakeLock(enabled: MaybeRefOrGetter<boolean> = true) {
	const store = createWakeLockController(toValue(enabled));
	const snap = bindStoreRef(store);

	watch(
		() => toValue(enabled),
		(next) => store.setEnabled(next),
	);

	return {
		supported: computed(() => snap.value.supported),
		active: computed(() => snap.value.active),
	};
}
