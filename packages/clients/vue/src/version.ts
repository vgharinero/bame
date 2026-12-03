import { type AppVersionOptions, createAppVersionStore } from '@bame/vanilla';
import { bindStoreRef, snapshotRefs } from './bind.js';
import { useBame } from './provider.js';

export type UseAppVersionOptions = Omit<AppVersionOptions, 'appVersion'>;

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
		...snapshotRefs(snap),
		checkForUpdate: store.checkForUpdate,
		reload: store.reload,
	};
}
