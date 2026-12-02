import type {
	AppVersionInfo,
	AppVersionInput,
	BameRuntime,
	UpdateProfileInput,
} from '@bame/core';
import {
	type PersistStorageMode,
	resolvePersistedUserId,
	resolveProviderAppVersion,
	writePersistedUserId,
} from '@bame/vanilla';
import {
	computed,
	type InjectionKey,
	inject,
	type MaybeRefOrGetter,
	provide,
	type Ref,
	ref,
	toValue,
	watch,
} from 'vue';

export interface BameContextValue {
	bame: BameRuntime;
	userId: Ref<string>;
	setUserId: (nextUserId: string) => void;
	appVersion: AppVersionInfo | null;
}

const BAME_INJECTION_KEY: InjectionKey<BameContextValue> = Symbol('bame');

export interface ProvideBameOptions {
	bame: BameRuntime;
	userId?: MaybeRefOrGetter<string | undefined>;
	initialUserId?: string;
	persist?: PersistStorageMode;
	storageKey?: string;
	profile?: MaybeRefOrGetter<UpdateProfileInput | undefined>;
	onUserIdChange?: (userId: string) => void;
	appVersion?: AppVersionInput;
}

/**
 * Provide a Bame runtime and reactive `userId` to descendant Vue components.
 */
export function provideBame(options: ProvideBameOptions): BameContextValue {
	const persist = options.persist ?? 'local';
	const storageKey = options.storageKey ?? 'bame:userId';
	const initialExplicit = toValue(options.userId);
	const userId = ref(
		initialExplicit ??
			resolvePersistedUserId(persist, storageKey, options.initialUserId),
	);

	watch(
		() => toValue(options.userId),
		(next) => {
			if (next !== undefined && next !== userId.value) {
				userId.value = next;
			}
		},
	);

	const effectiveUserId = computed(
		() => toValue(options.userId) ?? userId.value,
	);

	watch(
		[effectiveUserId, () => toValue(options.profile)],
		([nextUser, nextProfile]) => {
			void (async () => {
				if (typeof options.bame.profiles?.ensure === 'function') {
					await options.bame.profiles.ensure(nextUser).catch(() => {});
				}
				if (
					nextProfile &&
					typeof options.bame.profiles?.update === 'function'
				) {
					await options.bame.profiles
						.update(nextUser, nextProfile)
						.catch(() => {});
				}
			})();
		},
		{ immediate: true },
	);

	const setUserId = (nextUserId: string) => {
		if (toValue(options.userId) === undefined) {
			userId.value = nextUserId;
			writePersistedUserId(persist, storageKey, nextUserId);
		}
		options.onUserIdChange?.(nextUserId);
	};

	const ctx: BameContextValue = {
		bame: options.bame,
		userId: effectiveUserId,
		setUserId,
		appVersion: resolveProviderAppVersion(options.bame, options.appVersion),
	};
	provide(BAME_INJECTION_KEY, ctx);
	return ctx;
}

/** Read the nearest Bame context if available, or `null` outside `provideBame()`. */
export function useOptionalBame(): BameContextValue | null {
	return inject(BAME_INJECTION_KEY, null);
}

/** Read the Bame context provided by `provideBame()`. */
export function useBame(): BameContextValue {
	const ctx = inject(BAME_INJECTION_KEY, null);
	if (!ctx) {
		throw new Error(
			'useBame() must be called inside a component using provideBame()',
		);
	}
	return ctx;
}
