import {
	createEventTickerStore,
	createNoticeQueueStore,
	type EventTickerOptions,
	type NoticeQueueOptions,
	type TimedFeedItem,
} from '@bame/vanilla';
import { useVanillaStore } from './use-store.js';

export type { TimedFeedItem };

export type UseNoticeQueueOptions = NoticeQueueOptions;

/**
 * Timed FIFO announcement queue hook backed by `@bame/vanilla`.
 */
export function useNoticeQueue<T>(options: UseNoticeQueueOptions = {}) {
	const { store, snapshot } = useVanillaStore(
		() => createNoticeQueueStore<T>(options),
		[options.maxItems, options.ttlMs, options.exitMs],
		(instance) => instance.setSessionKey(options.sessionKey),
		[options.sessionKey],
	);

	return {
		items: snapshot.items,
		current: snapshot.current,
		push: store.push,
		clear: store.clear,
	};
}

export type UseEventTickerOptions<TEntry> = EventTickerOptions<TEntry>;

/**
 * Snapshot-safe event ticker queue backed by `@bame/vanilla`.
 */
export function useEventTicker<TEntry>(options: UseEventTickerOptions<TEntry>) {
	const { store, snapshot } = useVanillaStore(
		() => createEventTickerStore<TEntry>(options),
		[options.maxItems, options.ttlMs, options.exitMs],
		(instance) => instance.update(options),
		[options.entries, options.sessionKey, options.filter, options.getSignature],
	);

	return {
		items: snapshot.items,
		pushEntries: store.pushEntries,
		clear: store.clear,
	};
}
