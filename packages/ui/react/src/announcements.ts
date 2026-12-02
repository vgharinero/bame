import { diffBoundedLog } from '@bame/core/patterns';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface TimedFeedItem<T> {
	id: string;
	payload: T;
	exiting: boolean;
}

export interface UseNoticeQueueOptions {
	/** Maximum simultaneously visible items (default `1`). */
	maxItems?: number;
	/** Visible lifetime before exit transition begins (default `2400` ms). */
	ttlMs?: number;
	/** Exit animation duration before removal (default `260` ms). */
	exitMs?: number;
	/** Reset immediately when this key changes. */
	sessionKey?: string;
}

/**
 * Timed FIFO announcement queue driving phase banners, turn notices, and
 * toast pills with exit animation windows.
 */
export function useNoticeQueue<T>(options: UseNoticeQueueOptions = {}) {
	const maxItems = options.maxItems ?? 1;
	const ttlMs = options.ttlMs ?? 2400;
	const exitMs = options.exitMs ?? 260;

	const [items, setItems] = useState<TimedFeedItem<T>[]>([]);
	const seqRef = useRef(0);
	const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>[]>());
	const sessionRef = useRef(options.sessionKey);

	const clearItemTimers = useCallback((id: string) => {
		const handles = timersRef.current.get(id);
		if (!handles) return;
		for (const handle of handles) clearTimeout(handle);
		timersRef.current.delete(id);
	}, []);

	const clear = useCallback(() => {
		for (const id of [...timersRef.current.keys()]) clearItemTimers(id);
		setItems([]);
	}, [clearItemTimers]);

	useEffect(() => {
		if (sessionRef.current !== options.sessionKey) {
			sessionRef.current = options.sessionKey;
			clear();
		}
	}, [options.sessionKey, clear]);

	useEffect(() => () => clear(), [clear]);

	const push = useCallback(
		(incoming: T | readonly T[]) => {
			const list = Array.isArray(incoming)
				? (incoming as readonly T[])
				: [incoming as T];
			if (list.length === 0) return;

			const fresh: TimedFeedItem<T>[] = list.map((payload) => ({
				id: `notice-${++seqRef.current}`,
				payload,
				exiting: false,
			}));

			setItems((prev) => {
				const next = [...prev, ...fresh];
				const overflow = Math.max(0, next.length - maxItems);
				if (overflow > 0) {
					for (const dropped of next.slice(0, overflow)) {
						clearItemTimers(dropped.id);
					}
				}
				return next.slice(-maxItems);
			});

			for (const item of fresh) {
				const exitTimer = setTimeout(() => {
					setItems((prev) =>
						prev.map((cur) =>
							cur.id === item.id ? { ...cur, exiting: true } : cur,
						),
					);
				}, ttlMs);
				const removeTimer = setTimeout(() => {
					clearItemTimers(item.id);
					setItems((prev) => prev.filter((cur) => cur.id !== item.id));
				}, ttlMs + exitMs);
				timersRef.current.set(item.id, [exitTimer, removeTimer]);
			}
		},
		[maxItems, ttlMs, exitMs, clearItemTimers],
	);

	return {
		items,
		current: items[0] ?? null,
		push,
		clear,
	};
}

export interface UseEventTickerOptions<TEntry> extends UseNoticeQueueOptions {
	entries: readonly TEntry[];
	filter?: (entry: TEntry) => boolean;
	getSignature?: (entry: TEntry) => string;
}

/**
 * Snapshot-safe event ticker queue backed by `diffBoundedLog`, automatically
 * pushing only newly appended matching entries while handling log caps.
 */
export function useEventTicker<TEntry>(options: UseEventTickerOptions<TEntry>) {
	const {
		entries,
		sessionKey,
		filter,
		getSignature,
		maxItems = 2,
		ttlMs = 3400,
		exitMs = 300,
	} = options;
	const queue = useNoticeQueue<TEntry>({
		maxItems,
		ttlMs,
		exitMs,
		sessionKey,
	});
	const sessionRef = useRef(sessionKey);
	const prevEntriesRef = useRef<readonly TEntry[]>(entries);
	const filterRef = useRef(filter);
	filterRef.current = filter;
	const sigRef = useRef(getSignature);
	sigRef.current = getSignature;

	const pushEntries = useCallback(
		(batch: readonly TEntry[]) => {
			const accept = filterRef.current;
			const matching = accept ? batch.filter(accept) : batch;
			if (matching.length > 0) queue.push(matching);
		},
		[queue.push],
	);

	useEffect(() => {
		if (sessionRef.current !== sessionKey) {
			sessionRef.current = sessionKey;
			prevEntriesRef.current = entries;
			return;
		}
		const prev = prevEntriesRef.current;
		prevEntriesRef.current = entries;
		const delta = diffBoundedLog(prev, entries, sigRef.current);
		if (delta.length > 0) pushEntries(delta);
	}, [entries, sessionKey, pushEntries]);

	return {
		items: queue.items,
		pushEntries,
		clear: queue.clear,
	};
}
