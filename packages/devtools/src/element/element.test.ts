// @vitest-environment happy-dom
import { createBame, defineGame, type Match, type MatchView } from '@bame/core';
import {
	booleanField,
	defineSettings,
	numberField,
	setting,
	targetField,
} from '@bame/core/patterns';
import { defineScenario } from '@bame/core/replay';
import {
	createSandboxGame,
	defineSandboxAction,
	defineSandboxPlugin,
} from '@bame/sandbox';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDevtoolsStore, type DevtoolsStore } from '../store.js';
import type { DevtoolsHost } from './host.js';
import { type MountedDevtools, mountDevtools, resolvePick } from './index.js';

interface CounterState {
	count: number;
	marks: string[];
}

const base = defineGame({
	name: 'counter',
	players: { min: 2, max: 3 },
	setup: (): CounterState => ({ count: 0, marks: ['m1', 'm2'] }),
	moves: {
		add: (ctx, n: number) => {
			ctx.state.count += n;
			return ctx.endTurn();
		},
	},
});

const game = createSandboxGame(
	base,
	defineSandboxPlugin<CounterState>({
		id: 'counter',
		options: defineSettings({
			double: setting({
				label: 'Double adds',
				default: false,
				...booleanField(),
			}),
		}),
		actions: [
			defineSandboxAction({
				id: 'counter:set',
				label: 'Set count',
				fields: { count: numberField({ min: 0 }) },
				execute(ctx, { count }) {
					(ctx.state as CounterState).count = count;
				},
			}),
			defineSandboxAction({
				id: 'counter:erase',
				label: 'Erase mark',
				continuous: true,
				fields: { mark: targetField('mark') },
				execute(ctx, { mark }) {
					const state = ctx.state as CounterState;
					state.marks = state.marks.filter((m) => m !== mark);
				},
			}),
		],
	}),
);

async function fixture(
	capabilities: {
		sandbox?: boolean;
		history?: boolean;
		network?: boolean;
	} = {},
) {
	const bame = createBame({ games: [game], allowMatchLoad: true });
	const lobby = await bame.lobbies.create({ userId: 'a', game: game.name });
	await bame.lobbies.join({ userId: 'b', lobbyId: lobby.id });
	await bame.lobbies.join({ userId: 'c', lobbyId: lobby.id });
	const started = await bame.lobbies.start({ userId: 'a', lobbyId: lobby.id });
	const matchId = started.id;
	let viewer = 'a';
	let current = (await bame.matches.get(matchId, viewer)) as MatchView<unknown>;
	const listeners = new Set<() => void>();
	const refresh = async () => {
		current = (await bame.matches.get(matchId, viewer)) as MatchView<unknown>;
		for (const listener of listeners) listener();
	};
	const edit = vi.fn(async (id: string, payload?: unknown) => {
		const result = await bame.matches.move({
			userId: viewer,
			matchId,
			move: 'sandboxEdit',
			args: payload === undefined ? [id] : [id, payload],
		});
		await refresh();
		return result.ok
			? { ok: true as const }
			: { ok: false as const, code: result.code ?? result.error };
	});
	const loadMatch = vi.fn(async (match: Match) => {
		await bame.matches.load({ ...match, id: matchId });
		await refresh();
	});
	const move = async (player: string, n: number) => {
		await bame.matches.move({
			userId: player,
			matchId,
			move: 'add',
			args: [n],
		});
		await refresh();
	};
	const host: DevtoolsHost = {
		label: 'local',
		view: {
			get: () => current,
			subscribe: (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			playerId: () => viewer,
			setPlayerId: vi.fn((id: string) => {
				viewer = id;
				void refresh();
			}),
			seat: (id) => (id === 'a' ? { name: 'Alice' } : { bot: true }),
		},
		...(capabilities.sandbox === false ? {} : { sandbox: { game, edit } }),
		...(capabilities.history
			? {
					history: {
						game,
						getMatch: () => bame.matches.getFull(matchId),
						loadMatch,
					},
					scenarios: (players: readonly string[]) => [
						defineScenario(game, {
							id: 'big',
							label: 'Big count',
							players: [...players],
							script: [
								[players[0], 'sandboxEdit', 'counter:set', { count: 42 }],
							],
						}),
					],
				}
			: {}),
		...(capabilities.network ? { network: true as const } : {}),
	};
	return { bame, matchId, host, edit, loadMatch, move, refresh };
}

let mounted: MountedDevtools | null = null;
let store: DevtoolsStore;
afterEach(() => {
	mounted?.destroy();
	mounted = null;
	localStorage.clear();
});

const flush = async () => {
	for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const root = () => mounted?.element.shadowRoot as ShadowRoot;
const $ = (selector: string) => root().querySelector(selector) as HTMLElement;
const $$ = (selector: string) =>
	[...root().querySelectorAll(selector)] as HTMLElement[];
const button = (text: string) => {
	const found = $$('button').find((b) => b.textContent?.trim() === text);
	if (!found) throw new Error(`No button "${text}"`);
	return found as HTMLButtonElement;
};

async function mount(host: DevtoolsHost) {
	store = createDevtoolsStore({ storage: localStorage });
	mounted = mountDevtools({ store, host });
	await flush();
}

describe('<bame-devtools>', () => {
	it('renders a pill that opens a panel with only the available tabs', async () => {
		const { host } = await fixture({ sandbox: false });
		await mount(host);
		expect($('.pill')).not.toBeNull();
		button('Bame').click();
		await flush();
		expect(store.getSnapshot().panelMode).toBe('open');
		expect($('[role="dialog"]')).not.toBeNull();
		expect($$('[role="tab"]').map((t) => t.textContent?.trim())).toEqual([
			'Table',
		]);
		expect($('.context').textContent).toBe("local · turn 1 · Alice's turn");
		// Read-only without the sandbox capability.
		expect(
			$$('button').some((b) => b.textContent?.trim() === 'Take turn'),
		).toBe(false);
	});

	it('shows sandbox tabs and edits through the host', async () => {
		const { host, edit } = await fixture();
		await mount(host);
		store.open();
		await flush();
		expect($$('[role="tab"]').map((t) => t.textContent?.trim())).toEqual([
			'Table',
			'Actions',
			'Rules',
		]);
		button('⏸ Pause').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:pause', { paused: true });
		expect(button('▶ Resume')).toBeTruthy();
		button('Step 1').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:step', {});
		expect(root().textContent).toContain('budget 1');
		const takeTurn = $$('button').filter(
			(b) => b.textContent?.trim() === 'Take turn',
		);
		expect(takeTurn).toHaveLength(2);
		takeTurn[0].click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:takeTurn', {
			playerId: 'b',
			exclusive: true,
		});
		expect(host.view.setPlayerId).toHaveBeenCalledWith('b');
		expect($('.context').textContent).toBe("local · turn 2 · b's turn");
		const controls = $$('input[type="checkbox"]') as HTMLInputElement[];
		expect(controls.map((c) => c.checked)).toEqual([false, true, false]);
		controls[2].click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:control', {
			playerIds: ['b', 'c'],
		});
	});

	it('switches the viewed seat and renders edit errors inline', async () => {
		const { host, edit } = await fixture();
		edit.mockResolvedValueOnce({ ok: false, code: 'SANDBOX_PAUSED' });
		await mount(host);
		store.open();
		await flush();
		const radios = $$('input[type="radio"]') as HTMLInputElement[];
		expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
		radios[2].click();
		await flush();
		expect(host.view.setPlayerId).toHaveBeenCalledWith('c');
		button('⏸ Pause').click();
		await flush();
		expect($('.error').textContent).toContain('SANDBOX_PAUSED');
	});

	it('shows badges and resets overrides from the pill', async () => {
		const { host } = await fixture();
		await mount(host);
		store.setOverride('network.offline', true);
		store.setOverride('presence.b', 'away');
		await flush();
		expect($('.dot').dataset.state).toBe('offline');
		const reset = $('.overrides');
		expect(reset.textContent?.trim()).toBe('2 ⚑');
		reset.click();
		await flush();
		expect(store.getSnapshot().overrides).toEqual({});
		expect(store.getSnapshot().panelMode).toBe('minimized');
		expect($('.overrides')).toBeNull();
	});

	it('renders the pick pill and the scrub bar', async () => {
		const { host } = await fixture();
		await mount(host);
		store.pick('counter:set');
		await flush();
		expect($('.pick').textContent).toContain('Set count');
		button('Done').click();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'open',
			activeTool: null,
		});
		store.scrub(1, 3);
		await flush();
		expect($('.scrub .position').textContent).toBe('1/3');
		button('▶').click();
		expect(store.getSnapshot().timeline.index).toBe(2);
		button('Live').click();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'open',
			timeline: { index: null },
		});
	});

	it('plays the timeline back at the configured speed', async () => {
		vi.useFakeTimers();
		try {
			const { host } = await fixture();
			store = createDevtoolsStore();
			mounted = mountDevtools({ store, host });
			store.setSpeed(100);
			store.scrub(0, 2);
			store.play();
			mounted.element.render();
			await vi.advanceTimersByTimeAsync(100);
			mounted.element.render();
			expect(store.getSnapshot().timeline.index).toBe(1);
			await vi.advanceTimersByTimeAsync(100);
			mounted.element.render();
			expect(store.getSnapshot().timeline).toMatchObject({
				index: 2,
				playing: false,
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it('toggles with Shift+D and cancels pick/scrub with Escape', async () => {
		const { host } = await fixture();
		await mount(host);
		const key = (init: KeyboardEventInit) =>
			window.dispatchEvent(new KeyboardEvent('keydown', init));
		key({ key: 'D', shiftKey: true });
		expect(store.getSnapshot().panelMode).toBe('open');
		key({ key: 'D', shiftKey: true });
		expect(store.getSnapshot().panelMode).toBe('minimized');
		store.pick('counter:set');
		key({ key: 'Escape' });
		expect(store.getSnapshot().panelMode).toBe('open');
		store.scrub(0, 1);
		key({ key: 'Escape' });
		expect(store.getSnapshot().panelMode).toBe('open');
		// Escape outside the devtools belongs to the game.
		key({ key: 'Escape' });
		expect(store.getSnapshot().panelMode).toBe('open');
	});

	it('snaps the pill to the nearest corner when dragged', async () => {
		const { host } = await fixture();
		await mount(host);
		const pill = $('.pill');
		const pointer = (type: string, x: number, y: number) =>
			pill.dispatchEvent(
				new PointerEvent(type, {
					clientX: x,
					clientY: y,
					pointerId: 1,
					button: 0,
					bubbles: true,
					composed: true,
				}),
			);
		pointer('pointerdown', window.innerWidth - 20, window.innerHeight - 20);
		pointer('pointermove', 30, 30);
		pointer('pointerup', 30, 30);
		await flush();
		expect(store.getSnapshot().corner).toBe('top-left');
		expect(store.getSnapshot().panelMode).toBe('minimized');
		expect(
			JSON.parse(localStorage.getItem('bame.devtools') ?? '{}'),
		).toMatchObject({ corner: 'top-left' });
	});

	it('opens on a plain click and follows drags outside the pill', async () => {
		const { host } = await fixture();
		await mount(host);
		const capture = vi.fn();
		$('.pill').setPointerCapture = capture;
		const pointer = (target: EventTarget, type: string, x: number, y: number) =>
			target.dispatchEvent(
				new PointerEvent(type, {
					clientX: x,
					clientY: y,
					pointerId: 1,
					button: 0,
					bubbles: true,
					composed: true,
				}),
			);
		// Capturing would send the click to the pill instead of its open button.
		pointer($('.pill'), 'pointerdown', 50, 50);
		pointer($('.pill'), 'pointerup', 50, 50);
		$<HTMLButtonElement>('.pill .open').click();
		await flush();
		expect(capture).not.toHaveBeenCalled();
		expect(store.getSnapshot().panelMode).toBe('open');
		store.minimize();
		await flush();
		// A fast drag leaves the pill on its first move.
		pointer($('.pill'), 'pointerdown', 20, window.innerHeight - 20);
		pointer(document.body, 'pointermove', window.innerWidth - 30, 30);
		pointer(document.body, 'pointerup', window.innerWidth - 30, 30);
		await flush();
		expect(store.getSnapshot().corner).toBe('top-right');
	});

	it('styles slotted game tools like the panel', async () => {
		const { host } = await fixture();
		await mount(host);
		const sheets = document.querySelectorAll('style#bame-devtools-slotted');
		expect(sheets).toHaveLength(1);
		const css = sheets[0]?.textContent ?? '';
		expect(css).toContain('bame-devtools > [slot] button.primary {');
		expect(css).toContain('bame-devtools > [slot] .row + .row {');
		expect(css).not.toMatch(/(^|[,}]\s*)button \{/m);
	});

	it('hides slot-backed tabs until the host provides slotted content', async () => {
		const { host } = await fixture({ sandbox: false });
		await mount(host);
		store.open();
		await flush();
		expect($$('[role="tab"]').map((t) => t.textContent?.trim())).toEqual([
			'Table',
		]);
		const slotted = document.createElement('div');
		slotted.slot = 'scenarios';
		mounted?.element.appendChild(slotted);
		await flush();
		expect($$('[role="tab"]').map((t) => t.textContent?.trim())).toEqual([
			'Table',
			'Scenarios',
		]);
	});

	it('swaps hosts and unmounts cleanly', async () => {
		const first = await fixture();
		const second = await fixture({ sandbox: false });
		await mount(first.host);
		store.open();
		await flush();
		mounted?.setHost(second.host);
		await flush();
		expect($$('[role="tab"]').map((t) => t.textContent?.trim())).toEqual([
			'Table',
		]);
		const element = mounted?.element;
		mounted?.destroy();
		mounted = null;
		expect(element?.isConnected).toBe(false);
		expect(document.querySelector('bame-devtools')).toBeNull();
	});

	it('renders action forms from field descriptors and starts board picks', async () => {
		const { host, edit } = await fixture();
		await mount(host);
		store.open();
		store.setTab('actions');
		await flush();
		expect($$('section.group h3').map((h) => h.textContent)).toEqual([
			'sandbox',
			'counter',
		]);
		button('Set count ▸').click();
		await flush();
		const input = $('#bd-field-count') as HTMLInputElement;
		expect(input.type).toBe('number');
		input.value = '7';
		input.dispatchEvent(new Event('input'));
		button('Apply').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('counter:set', { count: 7 });
		expect(host.view.get()?.state).toMatchObject({ count: 7 });
		button('Erase mark ⌖').click();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'picking',
			activeTool: 'counter:erase',
		});
		store.endPick();
		const filter = $('input.filter') as HTMLInputElement;
		filter.value = 'erase';
		filter.dispatchEvent(new Event('input'));
		await flush();
		expect($$('button.action').map((b) => b.textContent?.trim())).toEqual([
			'Erase mark ⌖',
		]);
	});

	it('resolves board picks to the action target field', async () => {
		const { host } = await fixture();
		const edit = vi.fn();
		const endPick = vi.fn();
		const pick = resolvePick({
			game,
			view: host.view.get(),
			activeTool: 'counter:erase',
			edit,
			endPick,
		});
		expect(pick).toMatchObject({ actionId: 'counter:erase', target: 'mark' });
		pick?.onPick('m1');
		expect(edit).toHaveBeenCalledWith('counter:erase', { mark: 'm1' });
		expect(endPick).not.toHaveBeenCalled();
		expect(
			resolvePick({
				game,
				view: host.view.get(),
				activeTool: 'counter:set',
				edit,
				endPick,
			}),
		).toBeNull();
	});

	it('toggles plugin options from the Rules tab', async () => {
		const { host, edit } = await fixture();
		await mount(host);
		store.open();
		store.setTab('rules');
		await flush();
		const double = $$('label.switch').find((l) =>
			l.textContent?.includes('Double adds'),
		);
		(double?.querySelector('input') as HTMLInputElement).click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:option', {
			key: 'double',
			value: true,
		});
	});

	it('lists history, previews scrubbed steps, forks and checks replays', async () => {
		const { host, move, loadMatch, bame, matchId } = await fixture({
			history: true,
		});
		await move('a', 2);
		await move('b', 3);
		await mount(host);
		store.open();
		store.setTab('timeline');
		await flush();
		const steps = $$('button.step');
		expect(
			steps.map((b) => b.textContent?.replace(/\s+/g, ' ').trim()),
		).toEqual(['#2 b add 3 now', '#1 Alice add 2', '#0 setup']);
		steps[1].click();
		await flush();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'scrubbing',
			timeline: { index: 1 },
		});
		const preview = store.getSnapshot().timeline
			.preview as MatchView<CounterState>;
		expect(preview.state.count).toBe(2);
		expect(preview.playerId).toBe('a');
		expect($('.scrub .position').textContent).toBe('1/2');
		button('Fork').click();
		await flush();
		expect(loadMatch).toHaveBeenCalledTimes(1);
		expect((await bame.matches.getFull(matchId))?.history).toHaveLength(1);
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'open',
			timeline: { index: null, preview: null },
		});
		expect($('.notice').textContent?.trim()).toBe('Forked at #1');
		expect($$('button.step')).toHaveLength(2);
		button('Check').click();
		await flush();
		expect($('.notice').textContent?.trim()).toBe('Replay consistent ✓');
	});

	it('drives network overrides from the Network tab', async () => {
		const { host } = await fixture({ network: true });
		await mount(host);
		store.open();
		store.setTab('network');
		await flush();
		($('#bd-offline') as HTMLInputElement).click();
		const presence = $(
			'select[aria-label="Presence of b"]',
		) as HTMLSelectElement;
		presence.value = 'away';
		presence.dispatchEvent(new Event('change'));
		await flush();
		expect(store.getSnapshot().overrides).toEqual({
			'network.offline': true,
			'presence.b': 'away',
		});
		button('Reset network').click();
		expect(store.getSnapshot().overrides).toEqual({});
	});

	it('loads authored scenarios for the current seats', async () => {
		const { host, loadMatch, matchId } = await fixture({ history: true });
		await mount(host);
		store.open();
		store.setTab('scenarios');
		await flush();
		button('Load').click();
		await flush();
		expect(loadMatch).toHaveBeenCalledWith(
			expect.objectContaining({ id: matchId }),
		);
		expect(host.view.get()?.state).toMatchObject({ count: 42 });
		expect($('.notice').textContent?.trim()).toBe('Loaded “Big count”');
		store.setTab('table');
		await flush();
		store.setTab('scenarios');
		await flush();
		expect($('.notice')).toBeNull();
	});
});
