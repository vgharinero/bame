import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventTickerStore, createNoticeQueueStore } from './feeds.js';

afterEach(() => {
	vi.useRealTimers();
});

describe('feeds stores', () => {
	it('diffs bounded event logs with filter/TTL and expires notices on session reset', async () => {
		vi.useFakeTimers();
		const ticker = createEventTickerStore<{ id: number; type: string }>({
			entries: [{ id: 1, type: 'build' }],
			sessionKey: 's1',
			filter: (e) => e.type !== 'skip',
			ttlMs: 500,
			exitMs: 100,
			maxItems: 2,
		});
		const notices = createNoticeQueueStore<string>({
			ttlMs: 300,
			exitMs: 50,
			sessionKey: 's1',
		});

		try {
			expect(ticker.getSnapshot().items).toEqual([]);

			ticker.update({
				entries: [
					{ id: 1, type: 'build' },
					{ id: 2, type: 'skip' },
					{ id: 3, type: 'trade' },
				],
				sessionKey: 's1',
				filter: (e) => e.type !== 'skip',
				ttlMs: 500,
				exitMs: 100,
				maxItems: 2,
			});
			expect(ticker.getSnapshot().items.map((i) => i.payload.id)).toEqual([3]);

			await vi.advanceTimersByTimeAsync(500);
			expect(ticker.getSnapshot().items[0].exiting).toBe(true);
			await vi.advanceTimersByTimeAsync(100);
			expect(ticker.getSnapshot().items).toEqual([]);

			notices.push('Phase 2');
			expect(notices.getSnapshot().current?.payload).toBe('Phase 2');
			notices.setSessionKey('s2');
			expect(notices.getSnapshot().current).toBeNull();
		} finally {
			ticker.destroy();
			notices.destroy();
		}
	});
});
