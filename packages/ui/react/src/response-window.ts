import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseResponseWindowOptions {
	/** Scope key identifying the current interrupt (e.g. `offerId` or `auctionId`). */
	key: string | undefined;
	/** Whether the interrupt window is active. */
	active: boolean;
	/** Window duration in milliseconds. */
	durationMs: number;
	/**
	 * When `true` (default), arm automatically as soon as `active` and `key` are set.
	 * When `false`, call `arm(key)` once UI renders the prompt.
	 */
	autoStart?: boolean;
	/** Invoked once when the armed deadline reaches zero while still active. */
	onTimeout?: (key: string) => void;
}

/**
 * Track a deadline-bounded interrupt/reaction window (`waitFor`), preventing
 * AFK stalls in timed trade responses and auctions.
 */
export function useResponseWindow({
	key,
	active,
	durationMs,
	autoStart = true,
	onTimeout,
}: UseResponseWindowOptions) {
	const [windowState, setWindowState] = useState<{
		key: string;
		deadline: number;
	}>();
	const [now, setNow] = useState(() => Date.now());
	const onTimeoutRef = useRef(onTimeout);
	onTimeoutRef.current = onTimeout;
	const timedOutKeyRef = useRef<string | undefined>(undefined);

	const arm = useCallback(
		(targetKey: string) => {
			if (!active || !key || targetKey !== key) return;
			const nextDeadline = Date.now() + Math.max(0, durationMs);
			setWindowState((previous) =>
				previous?.key === targetKey
					? previous
					: { key: targetKey, deadline: nextDeadline },
			);
			setNow(Date.now());
		},
		[active, key, durationMs],
	);

	useEffect(() => {
		if (!autoStart || !active || !key) return;
		arm(key);
	}, [autoStart, active, key, arm]);

	const deadline =
		active && key && windowState?.key === key
			? windowState.deadline
			: undefined;
	const remainingMs =
		deadline !== undefined ? Math.max(0, deadline - now) : undefined;
	const expired = deadline !== undefined && remainingMs === 0;
	const ready = !active || !key || deadline !== undefined;

	useEffect(() => {
		if (deadline === undefined || !key) return;
		const delay = Math.max(0, deadline - Date.now());
		if (delay === 0) {
			setNow(Date.now());
			if (timedOutKeyRef.current !== key) {
				timedOutKeyRef.current = key;
				onTimeoutRef.current?.(key);
			}
			return;
		}
		const tick = setInterval(() => setNow(Date.now()), 250);
		const timeout = setTimeout(() => {
			setNow(Date.now());
			if (timedOutKeyRef.current !== key) {
				timedOutKeyRef.current = key;
				onTimeoutRef.current?.(key);
			}
		}, delay);
		return () => {
			clearInterval(tick);
			clearTimeout(timeout);
		};
	}, [deadline, key]);

	return {
		deadline,
		remainingMs,
		expired,
		ready,
		arm,
	};
}
