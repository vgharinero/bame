import {
	createEventTickerStore,
	createNoticeQueueStore,
	type EventTickerOptions,
	type NoticeQueueOptions,
	type TimedFeedItem,
} from '@bame/vanilla';
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef } from './bind.js';

export type { TimedFeedItem };

export interface UseNoticeQueueOptions
	extends Omit<NoticeQueueOptions, 'sessionKey'> {
	sessionKey?: MaybeRefOrGetter<string | undefined>;
}

/**
 * Timed FIFO announcement queue composable backed by `@bame/vanilla`.
 */
export function useNoticeQueue<T>(options: UseNoticeQueueOptions = {}) {
	const store = createNoticeQueueStore<T>({
		maxItems: options.maxItems,
		ttlMs: options.ttlMs,
		exitMs: options.exitMs,
		sessionKey: toValue(options.sessionKey),
	});
	const snap = bindStoreRef(store);

	watch(
		() => toValue(options.sessionKey),
		(key) => store.setSessionKey(key),
	);

	return {
		items: computed(() => snap.value.items),
		current: computed(() => snap.value.current),
		push: store.push,
		clear: store.clear,
	};
}

export interface UseEventTickerOptions<TEntry>
	extends Omit<EventTickerOptions<TEntry>, 'entries' | 'sessionKey'> {
	entries: MaybeRefOrGetter<readonly TEntry[]>;
	sessionKey?: MaybeRefOrGetter<string | undefined>;
}

/**
 * Snapshot-safe event ticker queue composable backed by `@bame/vanilla`.
 */
export function useEventTicker<TEntry>(options: UseEventTickerOptions<TEntry>) {
	const store = createEventTickerStore<TEntry>({
		entries: toValue(options.entries),
		maxItems: options.maxItems,
		ttlMs: options.ttlMs,
		exitMs: options.exitMs,
		sessionKey: toValue(options.sessionKey),
		filter: options.filter,
		getSignature: options.getSignature,
	});
	const snap = bindStoreRef(store);

	watch(
		[() => toValue(options.entries), () => toValue(options.sessionKey)],
		([entries, sessionKey]) => {
			store.update({
				entries,
				maxItems: options.maxItems,
				ttlMs: options.ttlMs,
				exitMs: options.exitMs,
				sessionKey,
				filter: options.filter,
				getSignature: options.getSignature,
			});
		},
	);

	return {
		items: computed(() => snap.value.items),
		pushEntries: store.pushEntries,
		clear: store.clear,
	};
}
