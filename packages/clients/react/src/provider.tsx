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
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from 'react';

export interface BameContextValue {
	bame: BameRuntime;
	userId: string;
	setUserId: (userId: string) => void;
	appVersion: AppVersionInfo | null;
}

const BameContext = createContext<BameContextValue | null>(null);

export interface BameProviderProps {
	bame: BameRuntime;
	userId?: string;
	initialUserId?: string;
	persist?: PersistStorageMode;
	storageKey?: string;
	profile?: UpdateProfileInput;
	onUserIdChange?: (userId: string) => void;
	appVersion?: AppVersionInput;
	children: ReactNode;
}

/**
 * Provide a `BameRuntime`, active `userId`, and optional build version metadata
 * to all Bame React hooks in the subtree.
 */
export const BameProvider = ({
	bame,
	userId: controlledUserId,
	initialUserId,
	persist = 'local',
	storageKey = 'bame:userId',
	profile,
	onUserIdChange,
	appVersion,
	children,
}: BameProviderProps) => {
	const [internalUserId, setInternalUserId] = useState<string>(() => {
		return (
			controlledUserId ??
			resolvePersistedUserId(persist, storageKey, initialUserId)
		);
	});

	const userId = controlledUserId ?? internalUserId;

	useEffect(() => {
		if (controlledUserId === undefined) {
			writePersistedUserId(persist, storageKey, userId);
		}
	}, [controlledUserId, persist, storageKey, userId]);

	const profileKey = profile ? JSON.stringify(profile) : '';

	// biome-ignore lint/correctness/useExhaustiveDependencies: profileKey captures deep field changes cleanly
	useEffect(() => {
		let active = true;
		const syncProfile = async () => {
			if (typeof bame.profiles?.ensure === 'function') {
				await bame.profiles.ensure(userId).catch(() => {});
			}
			if (active && profile && typeof bame.profiles?.update === 'function') {
				await bame.profiles.update(userId, profile).catch(() => {});
			}
		};
		void syncProfile();
		return () => {
			active = false;
		};
	}, [bame, userId, profileKey]);

	const setUserId = useCallback(
		(nextUserId: string) => {
			if (controlledUserId === undefined) {
				setInternalUserId(nextUserId);
				writePersistedUserId(persist, storageKey, nextUserId);
			}
			onUserIdChange?.(nextUserId);
		},
		[controlledUserId, persist, storageKey, onUserIdChange],
	);

	const resolvedAppVersion = useMemo(
		() => resolveProviderAppVersion(bame, appVersion),
		[bame, appVersion],
	);

	const value = useMemo<BameContextValue>(
		() => ({
			bame,
			userId,
			setUserId,
			appVersion: resolvedAppVersion,
		}),
		[bame, userId, setUserId, resolvedAppVersion],
	);

	return <BameContext.Provider value={value}>{children}</BameContext.Provider>;
};

export const useOptionalBame = (): BameContextValue | null =>
	useContext(BameContext);

export const useBame = (): BameContextValue => {
	const ctx = useContext(BameContext);
	if (!ctx) {
		throw new Error('useBame must be used inside a <BameProvider>');
	}
	return ctx;
};
