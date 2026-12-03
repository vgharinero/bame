import {
	createEventTickerStore,
	createNoticeQueueStore,
	type EventTickerOptions,
	type NoticeQueueOptions,
	type TimedFeedItem,
} from '@bame/vanilla';
import { type MaybeRefOrGetter, toValue, watch } from 'vue';
import { bindStoreRef, snapshotRefs, type WithRefs } from './bind.js';

export type { TimedFeedItem };

export type UseNoticeQueueOptions = WithRefs<NoticeQueueOptions, 'sessionKey'>;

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
		...snapshotRefs(snap),
		push: store.push,
		clear: store.clear,
	};
}

export type UseEventTickerOptions<TEntry> = WithRefs<
	EventTickerOptions<TEntry>,
	'entries'
> & {
	sessionKey?: MaybeRefOrGetter<string | undefined>;
};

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
		...snapshotRefs(snap),
		pushEntries: store.pushEntries,
		clear: store.clear,
	};
}
