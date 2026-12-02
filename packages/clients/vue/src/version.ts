import { createAppVersionStore } from '@bame/vanilla';
import { computed } from 'vue';
import { bindStoreRef } from './bind.js';
import { useBame } from './provider.js';

export interface UseAppVersionOptions {
	throttleMs?: number;
	checkOnMount?: boolean;
	checkOnFocus?: boolean;
}

/**
 * Expose client/server build version metadata and update detection state.
 */
export function useAppVersion(options: UseAppVersionOptions = {}) {
	const { bame, appVersion } = useBame();
	const store = createAppVersionStore(bame, {
		...options,
		appVersion: appVersion ?? undefined,
	});
	const snap = bindStoreRef(store);

	return {
		appVersion: computed(() => snap.value.appVersion),
		buildId: computed(() => snap.value.buildId),
		label: computed(() => snap.value.label),
		serverVersion: computed(() => snap.value.serverVersion),
		updateAvailable: computed(() => snap.value.updateAvailable),
		checkForUpdate: store.checkForUpdate,
		reload: store.reload,
	};
}
