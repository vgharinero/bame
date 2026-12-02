import type { AppVersionInfo, BameVersionState } from '@bame/core';
import { createAppVersionStore } from '@bame/vanilla';
import { useOptionalBame } from './provider.js';
import { useVanillaStore } from './use-store.js';

export interface UseAppVersionOptions {
	throttleMs?: number;
	checkOnMount?: boolean;
	checkOnFocus?: boolean;
}

export interface UseAppVersionResult {
	appVersion: AppVersionInfo | null;
	buildId: string | null;
	label: string | null;
	serverVersion: AppVersionInfo | null;
	updateAvailable: boolean;
	checkForUpdate: () => Promise<BameVersionState>;
	reload: () => void;
}

/**
 * Expose client/server build version metadata and update detection state.
 */
export const useAppVersion = ({
	throttleMs = 30_000,
	checkOnMount = true,
	checkOnFocus = true,
}: UseAppVersionOptions = {}): UseAppVersionResult => {
	const ctx = useOptionalBame();
	if (!ctx) {
		throw new Error('useAppVersion must be used inside a <BameProvider>');
	}

	const { store, snapshot } = useVanillaStore(
		() =>
			createAppVersionStore(ctx.bame, {
				throttleMs,
				checkOnMount,
				checkOnFocus,
				appVersion: ctx.appVersion ?? undefined,
			}),
		[ctx.bame, ctx.appVersion, throttleMs, checkOnMount, checkOnFocus],
	);

	return {
		appVersion: snapshot.appVersion,
		buildId: snapshot.buildId,
		label: snapshot.label,
		serverVersion: snapshot.serverVersion,
		updateAvailable: snapshot.updateAvailable,
		checkForUpdate: store.checkForUpdate,
		reload: store.reload,
	};
};
