import { createContext, type ReactNode, useCallback, useContext } from 'react';

const PlayerNamesContext = createContext<Readonly<Record<string, string>>>({});

/**
 * Provide human display labels for player IDs so state and moves remain keyed
 * by stable IDs while presentation layers resolve readable names.
 */
export function PlayerNamesProvider({
	names,
	children,
}: {
	names: Readonly<Record<string, string>>;
	children: ReactNode;
}) {
	return (
		<PlayerNamesContext.Provider value={names}>
			{children}
		</PlayerNamesContext.Provider>
	);
}

/** Read the full ID-to-name lookup map from `PlayerNamesProvider`. */
export function usePlayerNames(): Readonly<Record<string, string>> {
	return useContext(PlayerNamesContext);
}

/** Return a memoized `(id) => displayName` resolver with stable-ID fallback. */
export function usePlayerName(): (id: string) => string {
	const names = useContext(PlayerNamesContext);
	return useCallback(
		(id: string) => (Object.hasOwn(names, id) ? names[id] : id),
		[names],
	);
}
