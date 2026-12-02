import { useCallback, useEffect, useState } from 'react';

/**
 * Cross-tab synchronized boolean preference stored in `localStorage` as `'on' | 'off'`.
 */
export function useStoredBoolean(
	key: string,
	defaultValue = true,
): readonly [boolean, (next: boolean) => void] {
	const decode = useCallback(
		(raw: string | null) => (defaultValue ? raw !== 'off' : raw === 'on'),
		[defaultValue],
	);

	const [enabled, setEnabled] = useState<boolean>(() => {
		try {
			return typeof localStorage !== 'undefined'
				? decode(localStorage.getItem(key))
				: defaultValue;
		} catch {
			return defaultValue;
		}
	});

	useEffect(() => {
		if (typeof window === 'undefined') return;
		const sync = (event: StorageEvent) => {
			if (
				typeof localStorage !== 'undefined' &&
				event.storageArea === localStorage &&
				(event.key === key || event.key === null)
			) {
				setEnabled(decode(event.newValue));
			}
		};
		window.addEventListener('storage', sync);
		return () => window.removeEventListener('storage', sync);
	}, [key, decode]);

	const update = useCallback(
		(next: boolean) => {
			setEnabled(next);
			try {
				if (typeof localStorage !== 'undefined') {
					localStorage.setItem(key, next ? 'on' : 'off');
				}
			} catch {
				// Keep in-memory state working when storage is blocked.
			}
		},
		[key],
	);

	return [enabled, update] as const;
}
