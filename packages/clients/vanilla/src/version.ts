import {
	type AppVersionInfo,
	type AppVersionInput,
	type BameClientRuntime,
	type BameRuntime,
	type BameVersionState,
	normalizeAppVersion,
	resolveClientAppVersion,
	type Unsubscribe,
} from '@bame/core';
import {
	createListenerSet,
	isBameClientRuntime,
	type ReadableStore,
} from './internal.js';

export interface AppVersionOptions {
	throttleMs?: number;
	checkOnMount?: boolean;
	checkOnFocus?: boolean;
	appVersion?: AppVersionInput;
}

export interface AppVersionSnapshot {
	appVersion: AppVersionInfo | null;
	buildId: string | null;
	label: string | null;
	serverVersion: AppVersionInfo | null;
	updateAvailable: boolean;
}

export interface AppVersionStore extends ReadableStore<AppVersionSnapshot> {
	checkForUpdate(): Promise<BameVersionState>;
	reload(): void;
}

const lastVersionCheckAt = new WeakMap<BameClientRuntime, number>();

export function resolveProviderAppVersion(
	bame: BameRuntime,
	appVersion?: AppVersionInput,
): AppVersionInfo | null {
	if (appVersion !== undefined) return normalizeAppVersion(appVersion);
	if (isBameClientRuntime(bame)) {
		const clientVersion = bame.getVersionState().appVersion;
		if (clientVersion) return clientVersion;
	}
	return resolveClientAppVersion();
}

/**
 * Framework-agnostic app/build version & update-detection store.
 */
export function createAppVersionStore(
	bame: BameRuntime,
	options: AppVersionOptions = {},
): AppVersionStore {
	const throttleMs = options.throttleMs ?? 30_000;
	const checkOnMount = options.checkOnMount ?? true;
	const checkOnFocus = options.checkOnFocus ?? true;
	const contextAppVersion = resolveProviderAppVersion(bame, options.appVersion);
	const client = isBameClientRuntime(bame) ? bame : null;

	let disposed = false;
	let clientState: BameVersionState = client
		? client.getVersionState()
		: {
				appVersion: contextAppVersion,
				serverVersion: null,
				updateAvailable: false,
			};

	const getSnapshot = (): AppVersionSnapshot => {
		const resolvedAppVersion = contextAppVersion ?? clientState.appVersion;
		const serverVersion = clientState.serverVersion;
		const updateAvailable = Boolean(
			resolvedAppVersion &&
				serverVersion &&
				resolvedAppVersion.buildId !== serverVersion.buildId,
		);
		return {
			appVersion: resolvedAppVersion,
			buildId: resolvedAppVersion?.buildId ?? null,
			label: resolvedAppVersion?.label ?? null,
			serverVersion,
			updateAvailable,
		};
	};
	const emitter = createListenerSet(getSnapshot);

	let unsubVersion: Unsubscribe | undefined;
	if (client) {
		unsubVersion = client.subscribeVersion((next) => {
			if (disposed) return;
			clientState = next;
			emitter.emit();
		});
	}

	const maybeCheck = () => {
		if (disposed || !client) return;
		const now = Date.now();
		const last = lastVersionCheckAt.get(client);
		if (last !== undefined && now - last < throttleMs) return;
		lastVersionCheckAt.set(client, now);
		void client.checkVersion().then((next) => {
			if (!disposed) {
				clientState = next;
				emitter.emit();
			}
		});
	};

	if (client && (checkOnMount || checkOnFocus)) {
		if (checkOnMount) maybeCheck();
	}

	let removeFocusListeners: (() => void) | undefined;
	if (client && checkOnFocus) {
		const onVisibilityChange = () => {
			if (
				typeof document !== 'undefined' &&
				document.visibilityState === 'visible'
			) {
				maybeCheck();
			}
		};
		const onFocus = () => maybeCheck();
		if (typeof document !== 'undefined') {
			document.addEventListener('visibilitychange', onVisibilityChange);
		}
		if (typeof window !== 'undefined') {
			window.addEventListener('focus', onFocus);
		}
		removeFocusListeners = () => {
			if (typeof document !== 'undefined') {
				document.removeEventListener('visibilitychange', onVisibilityChange);
			}
			if (typeof window !== 'undefined') {
				window.removeEventListener('focus', onFocus);
			}
		};
	}

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		async checkForUpdate(): Promise<BameVersionState> {
			if (!client) {
				const local = getSnapshot().appVersion;
				return {
					appVersion: local,
					serverVersion: null,
					updateAvailable: false,
				};
			}
			lastVersionCheckAt.set(client, Date.now());
			const next = await client.checkVersion();
			clientState = next;
			emitter.emit();
			const local = contextAppVersion ?? next.appVersion;
			return {
				appVersion: local,
				serverVersion: next.serverVersion,
				updateAvailable: Boolean(
					local &&
						next.serverVersion &&
						local.buildId !== next.serverVersion.buildId,
				),
			};
		},
		reload() {
			if (
				typeof window !== 'undefined' &&
				typeof window.location?.reload === 'function'
			) {
				window.location.reload();
			}
		},
		destroy() {
			disposed = true;
			unsubVersion?.();
			removeFocusListeners?.();
			emitter.clear();
		},
	};
}
