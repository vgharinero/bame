// @vitest-environment happy-dom

import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	useEventTicker,
	useNoticeQueue,
	useResponseWindow,
	useScopedSelection,
} from './index.js';

const cleanups: (() => Promise<void>)[] = [];
async function render(element: ReactNode) {
	(
		globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
	).IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement('div');
	document.body.appendChild(container);
	const root = createRoot(container);
	await act(async () => root.render(element));
	cleanups.push(async () => {
		await act(async () => root.unmount());
		container.remove();
	});
	return {
		container,
		rerender: (next: ReactNode) => act(async () => root.render(next)),
	};
}

afterEach(async () => {
	vi.useRealTimers();
	for (const cleanup of cleanups.splice(0)) await cleanup();
	vi.restoreAllMocks();
});

describe('@bame/ui-react Tier 2 primitives', () => {
	it('manages timed response windows with manual arming and timeout callbacks', async () => {
		vi.useFakeTimers();
		const timedOut: string[] = [];
		let hook!: ReturnType<typeof useResponseWindow>;

		function Probe({
			keyId,
			active,
			autoStart,
		}: {
			keyId: string | undefined;
			active: boolean;
			autoStart: boolean;
		}) {
			hook = useResponseWindow({
				key: keyId,
				active,
				durationMs: 1000,
				autoStart,
				onTimeout: (k) => timedOut.push(k),
			});
			return null;
		}

		const ui = await render(
			<Probe keyId="offer-1" active={true} autoStart={false} />,
		);
		expect(hook.ready).toBe(false);
		expect(hook.deadline).toBeUndefined();

		await act(async () => hook.arm('offer-1'));
		expect(hook.ready).toBe(true);
		expect(hook.expired).toBe(false);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1000);
		});
		expect(hook.expired).toBe(true);
		expect(timedOut).toEqual(['offer-1']);

		await ui.rerender(
			<Probe keyId="offer-2" active={false} autoStart={true} />,
		);
		expect(hook.ready).toBe(true);
		expect(hook.deadline).toBeUndefined();
	});

	it('diffs bounded event logs in useEventTicker and expires items in useNoticeQueue', async () => {
		vi.useFakeTimers();
		let ticker!: ReturnType<
			typeof useEventTicker<{ id: number; type: string }>
		>;
		let notices!: ReturnType<typeof useNoticeQueue<string>>;

		function Probe({
			entries,
			sessionKey,
		}: {
			entries: Array<{ id: number; type: string }>;
			sessionKey: string;
		}) {
			ticker = useEventTicker({
				entries,
				sessionKey,
				filter: (e) => e.type !== 'skip',
				ttlMs: 500,
				exitMs: 100,
				maxItems: 2,
			});
			notices = useNoticeQueue<string>({ ttlMs: 300, exitMs: 50, sessionKey });
			return null;
		}

		const ui = await render(
			<Probe entries={[{ id: 1, type: 'build' }]} sessionKey="s1" />,
		);
		expect(ticker.items).toEqual([]);

		await ui.rerender(
			<Probe
				entries={[
					{ id: 1, type: 'build' },
					{ id: 2, type: 'skip' },
					{ id: 3, type: 'trade' },
				]}
				sessionKey="s1"
			/>,
		);
		expect(ticker.items.map((i) => i.payload.id)).toEqual([3]);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
		});
		expect(ticker.items[0].exiting).toBe(true);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(100);
		});
		expect(ticker.items).toEqual([]);

		await act(async () => notices.push('Phase 2'));
		expect(notices.current?.payload).toBe('Phase 2');
		await ui.rerender(<Probe entries={[]} sessionKey="s2" />);
		expect(notices.current).toBeNull();
	});

	it('auto-resets useScopedSelection on scope change', async () => {
		let state!: { selected: string | null };
		let setState!: (
			next:
				| { selected: string | null }
				| ((p: { selected: string | null }) => { selected: string | null }),
		) => void;
		let reset!: () => void;

		function Probe({ scope }: { scope: string }) {
			[state, setState, reset] = useScopedSelection<{
				selected: string | null;
			}>(scope, { selected: null });
			return null;
		}
		const ui = await render(<Probe scope="a:1:main" />);
		expect(state).toEqual({ selected: null });
		await act(async () => setState({ selected: 'card-1' }));
		expect(state).toEqual({ selected: 'card-1' });

		// Switching scope resets without needing effects
		await ui.rerender(<Probe scope="b:2:main" />);
		expect(state).toEqual({ selected: null });

		await act(async () => setState({ selected: 'card-2' }));
		await act(async () => reset());
		expect(state).toEqual({ selected: null });
	});
});
