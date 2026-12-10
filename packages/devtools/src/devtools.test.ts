import {
	type BameRuntime,
	BameTransportError,
	createBame,
	defineGame,
	type MoveContext,
	matchPresenceScope,
	type PresenceSnapshot,
} from '@bame/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createDevtoolsStore,
	NETWORK_OVERRIDES,
	withNetworkSimulation,
} from './index.js';

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
	};
}

describe('createDevtoolsStore', () => {
	it('transitions between panel modes', () => {
		const store = createDevtoolsStore();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'minimized',
			corner: 'bottom-right',
			activeTool: null,
			timeline: { index: null, length: 0 },
			busy: false,
		});
		store.open();
		expect(store.getSnapshot().panelMode).toBe('open');
		store.pick('risk:set-armies');
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'picking',
			activeTool: 'risk:set-armies',
			busy: true,
		});
		store.endPick();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'open',
			activeTool: null,
			busy: false,
		});
		store.scrub(12, 40);
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'scrubbing',
			timeline: { index: 12, length: 40 },
			busy: true,
		});
		store.scrub(99, 40);
		expect(store.getSnapshot().timeline).toMatchObject({
			index: 40,
			length: 40,
		});
		store.returnToLive();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'open',
			timeline: { index: null, length: 40 },
		});
		store.pick('x');
		store.minimize();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'minimized',
			activeTool: null,
		});
	});

	it('starts in the default corner until one is persisted', () => {
		const storage = memoryStorage();
		const store = createDevtoolsStore({
			storage,
			defaultCorner: 'bottom-left',
		});
		expect(store.getSnapshot().corner).toBe('bottom-left');
		store.setCorner('top-right');
		expect(
			createDevtoolsStore({
				storage,
				defaultCorner: 'bottom-left',
			}).getSnapshot().corner,
		).toBe('top-right');
	});

	it('persists the selected tab and playback speed', () => {
		const storage = memoryStorage();
		const store = createDevtoolsStore({ storage });
		expect(store.getSnapshot().panelTab).toBe('players');
		expect(store.getSnapshot().timeline.speedMs).toBe(500);
		store.setTab('history');
		store.setSpeed(5);
		expect(store.getSnapshot().timeline.speedMs).toBe(16);
		store.setSpeed(250);
		expect(() => store.setTab('nope' as never)).toThrow(/Unknown devtools tab/);
		const again = createDevtoolsStore({ storage });
		expect(again.getSnapshot()).toMatchObject({
			panelTab: 'history',
			timeline: { speedMs: 250 },
		});
		const broken = createDevtoolsStore({
			storage: memoryStorage({
				'bame.devtools': JSON.stringify({ panelTab: 'x', speedMs: 'fast' }),
			}),
		});
		expect(broken.getSnapshot()).toMatchObject({
			panelTab: 'players',
			timeline: { speedMs: 500 },
		});
	});

	it('persists the panel layout and clamps its width', () => {
		const storage = memoryStorage();
		const store = createDevtoolsStore({ storage });
		expect(store.getSnapshot().panelLayout).toEqual({
			docked: false,
			width: 480,
		});
		store.setLayout({ docked: true });
		store.setLayout({ width: 5000 });
		expect(store.getSnapshot().panelLayout).toEqual({
			docked: true,
			width: 1200,
		});
		store.setLayout({ width: 100 });
		expect(store.getSnapshot().panelLayout.width).toBe(320);
		expect(() => store.setLayout({ width: Number.NaN })).toThrow(
			/Invalid panel width/,
		);
		expect(createDevtoolsStore({ storage }).getSnapshot().panelLayout).toEqual({
			docked: true,
			width: 320,
		});
		const broken = createDevtoolsStore({
			storage: memoryStorage({
				'bame.devtools': JSON.stringify({
					panelLayout: { docked: 'yes', width: 9000 },
				}),
			}),
		});
		expect(broken.getSnapshot().panelLayout).toEqual({
			docked: false,
			width: 1200,
		});
	});

	it('plays back only while scrubbing and stops when leaving it', () => {
		const store = createDevtoolsStore();
		store.play();
		expect(store.getSnapshot().timeline.playing).toBe(false);
		store.scrub(2, 5);
		store.play();
		expect(store.getSnapshot().timeline.playing).toBe(true);
		store.scrub(3, 5);
		expect(store.getSnapshot().timeline.playing).toBe(true);
		store.pause();
		expect(store.getSnapshot().timeline.playing).toBe(false);
		store.play();
		store.scrub(5, 5);
		expect(store.getSnapshot().timeline).toMatchObject({
			index: 5,
			playing: false,
		});
		store.play();
		store.returnToLive();
		expect(store.getSnapshot().timeline).toMatchObject({
			index: null,
			playing: false,
		});
		store.scrub(1, 5);
		store.play();
		store.minimize();
		expect(store.getSnapshot().timeline.playing).toBe(false);
	});

	it('keeps a scrub preview only while scrubbing', () => {
		const store = createDevtoolsStore();
		const view = { id: 'm', version: 3 };
		store.setPreview(view);
		expect(store.getSnapshot().timeline.preview).toBeNull();
		store.scrub(1, 4);
		store.setPreview(view);
		expect(store.getSnapshot().timeline.preview).toBe(view);
		store.returnToLive();
		expect(store.getSnapshot().timeline.preview).toBeNull();
	});

	it('derives busy from multiple independent sources', () => {
		const store = createDevtoolsStore();
		store.setBusy('arena-animation', true);
		store.setBusy('devtools-preview', true);
		expect(store.getSnapshot()).toMatchObject({
			busy: true,
			busySources: ['arena-animation', 'devtools-preview'],
		});
		store.setBusy('arena-animation', false);
		expect(store.getSnapshot().busy).toBe(true);
		store.setBusy('devtools-preview', false);
		expect(store.getSnapshot()).toMatchObject({ busy: false, busySources: [] });
	});

	it('notifies subscribers only on change with stable snapshots', () => {
		const store = createDevtoolsStore();
		const listener = vi.fn();
		const off = store.subscribe(listener);
		const first = store.getSnapshot();
		store.minimize();
		store.setBusy('a', false);
		expect(listener).not.toHaveBeenCalled();
		expect(store.getSnapshot()).toBe(first);
		store.open();
		expect(listener).toHaveBeenCalledTimes(1);
		expect(listener.mock.calls[0][0]).toBe(store.getSnapshot());
		expect(Object.isFrozen(store.getSnapshot())).toBe(true);
		off();
		store.minimize();
		expect(listener).toHaveBeenCalledTimes(1);
		store.subscribe(listener);
		store.destroy();
		store.open();
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it('persists the corner through the injected storage', () => {
		const storage = memoryStorage();
		const store = createDevtoolsStore({ storage, key: 'dt' });
		store.setCorner('top-left');
		expect(JSON.parse(storage.data.get('dt') ?? '')).toMatchObject({
			corner: 'top-left',
		});
		expect(
			createDevtoolsStore({ storage, key: 'dt' }).getSnapshot().corner,
		).toBe('top-left');
		const broken = memoryStorage({ dt: '{nope' });
		expect(
			createDevtoolsStore({ storage: broken, key: 'dt' }).getSnapshot().corner,
		).toBe('bottom-right');
		expect(() => store.setCorner('middle' as never)).toThrow(/corner/);
		const failing = {
			getItem: () => {
				throw new Error('denied');
			},
			setItem: () => {
				throw new Error('denied');
			},
		};
		const safe = createDevtoolsStore({ storage: failing });
		expect(() => safe.setCorner('top-right')).not.toThrow();
	});

	it('keeps a plain override map', () => {
		const store = createDevtoolsStore();
		store.setOverride('presence.p2', 'offline');
		store.setOverride('network.latencyMs', 300);
		expect(store.getSnapshot().overrides).toEqual({
			'presence.p2': 'offline',
			'network.latencyMs': 300,
		});
		store.clearOverride('presence.p2');
		store.setOverride('network.latencyMs', undefined);
		expect(store.getSnapshot().overrides).toEqual({});
		store.setOverride('a', 1);
		store.resetOverrides();
		expect(store.getSnapshot().overrides).toEqual({});
	});
});

const counter = defineGame({
	name: 'counter',
	players: 2,
	setup: () => ({ n: 0 }),
	moves: { inc: (ctx: MoveContext<{ n: number }>) => void ctx.state.n++ },
	turn: { allowOutOfTurn: true },
});

async function setupMatch() {
	const bame = createBame({ games: [counter] });
	const lobby = await bame.lobbies.create({ userId: 'p1', game: 'counter' });
	await bame.lobbies.join({ userId: 'p2', lobbyId: lobby.id });
	const match = await bame.lobbies.start({ userId: 'p1', lobbyId: lobby.id });
	return { bame: bame as unknown as BameRuntime, matchId: match.id };
}

describe('withNetworkSimulation', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('passes calls through unchanged without overrides', async () => {
		const { bame, matchId } = await setupMatch();
		const runtime = withNetworkSimulation(bame, createDevtoolsStore());
		const result = await runtime.matches.move({
			userId: 'p1',
			matchId,
			move: 'inc',
			args: [],
		});
		expect(result).toMatchObject({ ok: true });
	});

	it('delays calls and subscription updates by the simulated latency', async () => {
		const { bame, matchId } = await setupMatch();
		const store = createDevtoolsStore();
		const runtime = withNetworkSimulation(bame, store);
		store.setOverride(NETWORK_OVERRIDES.latencyMs, 500);
		const updates: number[] = [];
		runtime.matches.subscribe(
			matchId,
			'p1',
			(_view, version) => void updates.push(version),
		);
		let settled = false;
		const pending = runtime.matches
			.move({ userId: 'p1', matchId, move: 'inc', args: [] })
			.then(() => {
				settled = true;
			});
		await vi.advanceTimersByTimeAsync(499);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		await pending;
		expect(settled).toBe(true);
		expect(updates).toEqual([]);
		await vi.advanceTimersByTimeAsync(500);
		expect(updates).toEqual([2]);
	});

	it('fails the next N mutating calls but not reads', async () => {
		const { bame, matchId } = await setupMatch();
		const store = createDevtoolsStore();
		const runtime = withNetworkSimulation(bame, store);
		store.setOverride(NETWORK_OVERRIDES.failNext, 2);
		await expect(runtime.matches.get(matchId, 'p1')).resolves.toBeTruthy();
		const input = { userId: 'p1', matchId, move: 'inc', args: [] };
		await expect(runtime.matches.move(input)).rejects.toMatchObject({
			code: 'NETWORK_SIMULATED_FAILURE',
		});
		expect(store.getSnapshot().overrides[NETWORK_OVERRIDES.failNext]).toBe(1);
		await expect(runtime.matches.move(input)).rejects.toBeInstanceOf(
			BameTransportError,
		);
		expect(store.getSnapshot().overrides).toEqual({});
		await expect(runtime.matches.move(input)).resolves.toMatchObject({
			ok: true,
		});
	});

	it('rejects everything and drops updates while offline', async () => {
		const { bame, matchId } = await setupMatch();
		const store = createDevtoolsStore();
		const runtime = withNetworkSimulation(bame, store);
		const updates: number[] = [];
		runtime.matches.subscribe(
			matchId,
			'p1',
			(_view, version) => void updates.push(version),
		);
		store.setOverride(NETWORK_OVERRIDES.offline, true);
		await expect(runtime.matches.get(matchId, 'p1')).rejects.toMatchObject({
			code: 'NETWORK_OFFLINE',
		});
		await bame.matches.move({ userId: 'p2', matchId, move: 'inc', args: [] });
		expect(updates).toEqual([]);
		store.clearOverride(NETWORK_OVERRIDES.offline);
		await bame.matches.move({ userId: 'p2', matchId, move: 'inc', args: [] });
		expect(updates).toEqual([3]);
	});

	it('fakes presence in reads and subscriptions', async () => {
		const { bame, matchId } = await setupMatch();
		const store = createDevtoolsStore();
		const runtime = withNetworkSimulation(bame, store, { now: () => 1000 });
		const scope = matchPresenceScope(matchId);
		await runtime.presence.report({ scope, userId: 'p1', status: 'online' });
		const seen: PresenceSnapshot[] = [];
		runtime.presence.subscribe(scope, (snapshot) => void seen.push(snapshot));
		store.setOverride('presence.p2', 'away');
		expect(seen.at(-1)?.entries.p2).toMatchObject({
			status: 'away',
			updatedAt: 1000,
		});
		const snapshot = await runtime.presence.get(scope);
		expect(snapshot.entries.p1.status).toBe('online');
		expect(snapshot.entries.p2.status).toBe('away');
		await bame.presence.report({ scope, userId: 'p1', status: 'offline' });
		expect(seen.at(-1)?.entries).toMatchObject({
			p1: { status: 'offline' },
			p2: { status: 'away' },
		});
		store.setOverride('presence.p2', 'bogus');
		expect((await runtime.presence.get(scope)).entries.p2).toBeUndefined();
	});

	it('notifies active subscriptions when offline toggles on and off', async () => {
		const { bame, matchId } = await setupMatch();
		const store = createDevtoolsStore();
		const runtime = withNetworkSimulation(bame, store);
		let readyCount = 0;
		const errors: unknown[] = [];
		const off = runtime.matches.subscribe(matchId, 'p1', () => {}, {
			onReady: () => void readyCount++,
			onError: (err) => void errors.push(err),
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(readyCount).toBe(1);
		store.setOverride(NETWORK_OVERRIDES.offline, true);
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatchObject({ code: 'NETWORK_OFFLINE' });

		store.setOverride(NETWORK_OVERRIDES.latencyMs, 100);
		store.clearOverride(NETWORK_OVERRIDES.offline);
		expect(readyCount).toBe(1);
		await vi.advanceTimersByTimeAsync(100);
		expect(readyCount).toBe(2);

		off();
		store.setOverride(NETWORK_OVERRIDES.offline, true);
		expect(errors).toHaveLength(1);
	});
});
