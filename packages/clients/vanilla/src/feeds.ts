import { diffBoundedLog } from '@bame/core/patterns';
import { createListenerSet, type ReadableStore } from './internal.js';

export interface TimedFeedItem<T> {
	id: string;
	payload: T;
	exiting: boolean;
}

export interface NoticeQueueOptions {
	/** Maximum simultaneously visible items (default `1`). */
	maxItems?: number;
	/** Visible lifetime before exit transition begins (default `2400` ms). */
	ttlMs?: number;
	/** Exit animation duration before removal (default `260` ms). */
	exitMs?: number;
	/** Reset immediately when this key changes. */
	sessionKey?: string;
}

export interface NoticeQueueSnapshot<T> {
	items: TimedFeedItem<T>[];
	current: TimedFeedItem<T> | null;
}

export interface NoticeQueueStore<T>
	extends ReadableStore<NoticeQueueSnapshot<T>> {
	push(incoming: T | readonly T[]): void;
	clear(): void;
	setSessionKey(sessionKey?: string): void;
}

/**
 * Timed FIFO announcement queue store driving phase banners, turn notices,
 * and toast pills with exit animation windows.
 */
export function createNoticeQueueStore<T>(
	options: NoticeQueueOptions = {},
): NoticeQueueStore<T> {
	const maxItems = options.maxItems ?? 1;
	const ttlMs = options.ttlMs ?? 2400;
	const exitMs = options.exitMs ?? 260;

	let sessionKey = options.sessionKey;
	let items: TimedFeedItem<T>[] = [];
	let seq = 0;
	let disposed = false;
	const timers = new Map<string, ReturnType<typeof setTimeout>[]>();

	const getSnapshot = (): NoticeQueueSnapshot<T> => ({
		items,
		current: items[0] ?? null,
	});
	const emitter = createListenerSet(getSnapshot);

	const clearItemTimers = (id: string) => {
		const handles = timers.get(id);
		if (!handles) return;
		for (const handle of handles) clearTimeout(handle);
		timers.delete(id);
	};

	const clear = () => {
		for (const id of [...timers.keys()]) clearItemTimers(id);
		if (items.length === 0) return;
		items = [];
		emitter.emit();
	};

	const push = (incoming: T | readonly T[]) => {
		if (disposed) return;
		const list = Array.isArray(incoming)
			? (incoming as readonly T[])
			: [incoming as T];
		if (list.length === 0) return;

		const fresh: TimedFeedItem<T>[] = list.map((payload) => ({
			id: `notice-${++seq}`,
			payload,
			exiting: false,
		}));

		const next = [...items, ...fresh];
		const overflow = Math.max(0, next.length - maxItems);
		if (overflow > 0) {
			for (const dropped of next.slice(0, overflow)) {
				clearItemTimers(dropped.id);
			}
		}
		items = next.slice(-maxItems);
		emitter.emit();

		for (const item of fresh) {
			const exitTimer = setTimeout(() => {
				if (disposed) return;
				items = items.map((cur) =>
					cur.id === item.id ? { ...cur, exiting: true } : cur,
				);
				emitter.emit();
			}, ttlMs);
			const removeTimer = setTimeout(() => {
				clearItemTimers(item.id);
				if (disposed) return;
				items = items.filter((cur) => cur.id !== item.id);
				emitter.emit();
			}, ttlMs + exitMs);
			timers.set(item.id, [exitTimer, removeTimer]);
		}
	};

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		push,
		clear,
		setSessionKey(nextKey?: string) {
			if (sessionKey === nextKey) return;
			sessionKey = nextKey;
			clear();
		},
		destroy() {
			disposed = true;
			clear();
			emitter.clear();
		},
	};
}

export interface EventTickerOptions<TEntry> extends NoticeQueueOptions {
	entries: readonly TEntry[];
	filter?: (entry: TEntry) => boolean;
	getSignature?: (entry: TEntry) => string;
}

export interface EventTickerSnapshot<TEntry> {
	items: TimedFeedItem<TEntry>[];
}

export interface EventTickerStore<TEntry>
	extends ReadableStore<EventTickerSnapshot<TEntry>> {
	pushEntries(batch: readonly TEntry[]): void;
	update(options: EventTickerOptions<TEntry>): void;
	clear(): void;
}

/**
 * Snapshot-safe event ticker queue backed by `diffBoundedLog`.
 */
export function createEventTickerStore<TEntry>(
	initialOptions: EventTickerOptions<TEntry>,
): EventTickerStore<TEntry> {
	let options = { ...initialOptions };
	let prevEntries = initialOptions.entries;
	let sessionKey = initialOptions.sessionKey;

	const queue = createNoticeQueueStore<TEntry>({
		maxItems: initialOptions.maxItems ?? 2,
		ttlMs: initialOptions.ttlMs ?? 3400,
		exitMs: initialOptions.exitMs ?? 300,
		sessionKey: initialOptions.sessionKey,
	});

	const getSnapshot = (): EventTickerSnapshot<TEntry> => ({
		items: queue.getSnapshot().items,
	});
	const emitter = createListenerSet(getSnapshot);
	const unsub = queue.subscribe(() => emitter.emit());

	const pushEntries = (batch: readonly TEntry[]) => {
		const accept = options.filter;
		const matching = accept ? batch.filter(accept) : batch;
		if (matching.length > 0) queue.push(matching);
	};

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		pushEntries,
		clear: queue.clear,
		update(nextOptions: EventTickerOptions<TEntry>) {
			options = { ...nextOptions };
			if (sessionKey !== nextOptions.sessionKey) {
				sessionKey = nextOptions.sessionKey;
				prevEntries = nextOptions.entries;
				queue.setSessionKey(nextOptions.sessionKey);
				return;
			}
			const prev = prevEntries;
			prevEntries = nextOptions.entries;
			const delta = diffBoundedLog(
				prev,
				nextOptions.entries,
				nextOptions.getSignature,
			);
			if (delta.length > 0) pushEntries(delta);
		},
		destroy() {
			unsub();
			queue.destroy();
			emitter.clear();
		},
	};
}
