// @vitest-environment happy-dom
import { createBame, defineGame, type Match, type MatchView } from '@bame/core';
import {
	booleanField,
	defineSettings,
	isMessageReference,
	numberField,
	setting,
	type Text,
	targetField,
	textField,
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
import {
	devtoolsMessages,
	type MountedDevtools,
	mountDevtools,
	resolvePick,
} from './index.js';
import { devtoolsMessagesEs } from '../locales/es.js';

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
				group: 'Counter',
				submit: 'Set',
				fields: {
					count: {
						...numberField({ min: 0 }),
						label: 'Count',
						initial: (view) => (view.state as CounterState).count,
					},
				},
				execute(ctx, { count }) {
					(ctx.state as CounterState).count = count;
				},
			}),
			defineSandboxAction({
				id: 'counter:erase',
				label: 'Erase mark',
				group: 'Marks',
				continuous: true,
				fields: { mark: { ...targetField('mark'), label: 'Mark' } },
				execute(ctx, { mark }) {
					const state = ctx.state as CounterState;
					state.marks = state.marks.filter((m) => m !== mark);
				},
			}),
			defineSandboxAction({
				id: 'counter:tag',
				label: 'Tag mark',
				group: 'Marks',
				fields: {
					mark: {
						...textField(),
						label: 'Mark',
						choices: (view) =>
							(view.state as CounterState).marks.map((m) => ({
								value: m,
								label: m.toUpperCase(),
							})),
					},
					playerId: {
						...targetField('player'),
						subject: true,
						label: 'Player',
					},
				},
				execute(ctx, { mark, playerId }) {
					const state = ctx.state as CounterState;
					state.marks = state.marks.map((m) =>
						m === mark ? `${m}@${playerId}` : m,
					);
				},
			}),
			defineSandboxAction({
				id: 'counter:gift',
				label: 'Gift',
				group: 'Counter',
				fields: { to: { ...targetField('player'), label: 'To' } },
				execute() {},
			}),
			defineSandboxAction({
				id: 'counter:hidden',
				label: 'Hidden tool',
				visible: () => false,
				fields: {},
				execute() {},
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
	let matchId = started.id;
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
	/** A new match (new id) behind the same host, like a restart. */
	const restart = async () => {
		const next = await bame.lobbies.create({ userId: 'a', game: game.name });
		await bame.lobbies.join({ userId: 'b', lobbyId: next.id });
		await bame.lobbies.join({ userId: 'c', lobbyId: next.id });
		matchId = (await bame.lobbies.start({ userId: 'a', lobbyId: next.id })).id;
		await refresh();
	};
	return {
		bame,
		get matchId() {
			return matchId;
		},
		host,
		edit,
		loadMatch,
		move,
		refresh,
		restart,
	};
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

const tabs = () => $$('[role="tab"]').map((t) => t.textContent?.trim());
const seatRow = (id: string) => $(`tr[data-seat="${id}"]`);
const playedBy = (id: string, who: 'bot' | 'you') =>
	seatRow(id).querySelector(`[data-played-by="${who}"]`) as HTMLButtonElement;
const pressed = (id: string) =>
	playedBy(id, 'you').getAttribute('aria-pressed') === 'true' ? 'you' : 'bot';

describe('<bame-devtools>', () => {
	it('renders a pill that opens a panel with only the available tabs', async () => {
		const { host } = await fixture({ sandbox: false });
		await mount(host);
		expect($('.pill')).not.toBeNull();
		button('Bame').click();
		await flush();
		expect(store.getSnapshot().panelMode).toBe('open');
		expect($('[role="dialog"]')).not.toBeNull();
		expect(tabs()).toEqual(['Players', 'Inspect']);
		expect($('.mode').textContent).toBe('local');
		expect($('.context').textContent).toBe('Turn 1 · Alice');
		// Read-only without the sandbox capability: no Played by, no Give turn, no header controls.
		expect($$('[data-played-by]')).toHaveLength(0);
		expect($('.give-turn')).toBeNull();
		expect($('[data-control="pause"]')).toBeNull();
		expect(seatRow('b').textContent).toContain('Bot');
	});

	it('keeps Pause and Step in the header on every tab', async () => {
		const { host, edit } = await fixture({ history: true });
		await mount(host);
		store.open();
		await flush();
		expect(tabs()).toEqual([
			'Players',
			'Edit',
			'Rules',
			'States',
			'History',
			'Inspect',
		]);
		store.setTab('inspect');
		await flush();
		expect($('[data-control="step"]')).toBeNull();
		$('[data-control="pause"]').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:pause', { paused: true });
		expect($('[data-control="pause"]').textContent?.trim()).toBe('Resume bots');
		expect($('.feedback').textContent?.trim()).toBe('Bots paused');
		$('[data-control="step"]').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:step', {});
		expect(($('[data-control="step"]') as HTMLButtonElement).disabled).toBe(
			true,
		);
		expect($('[data-control="step"] .step-dot')).not.toBeNull();
	});

	it('gives the turn without changing who plays the seat', async () => {
		const { host, edit } = await fixture();
		await mount(host);
		store.open();
		await flush();
		expect(['a', 'b', 'c'].map(pressed)).toEqual(['you', 'bot', 'bot']);
		const give = $$('.give-turn');
		expect(give).toHaveLength(2);
		give[0].click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:takeTurn', {
			playerId: 'b',
			control: false,
		});
		// b is a bot seat: the bot plays it, the view stays on yours.
		expect(host.view.setPlayerId).not.toHaveBeenCalled();
		expect(['a', 'b', 'c'].map(pressed)).toEqual(['you', 'bot', 'bot']);
		expect($('.context').textContent).toBe('Turn 2 · b');
		expect($('.feedback').textContent?.trim()).toBe('Turn given to b');
	});

	it('Played by: taking over the seat the game waits on views it (no stall)', async () => {
		const { host, edit } = await fixture();
		await mount(host);
		store.open();
		await flush();
		$$('.give-turn')[0].click();
		await flush();
		playedBy('b', 'you').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:control', {
			playerIds: ['a', 'b'],
		});
		expect(host.view.setPlayerId).toHaveBeenLastCalledWith('b');
		expect(host.view.playerId()).toBe('b');
		expect(['a', 'b', 'c'].map(pressed)).toEqual(['you', 'you', 'bot']);
		expect($('[data-view-seat="b"]').getAttribute('aria-pressed')).toBe('true');
		// A seat you play that is not current does not steal the view.
		playedBy('c', 'you').click();
		await flush();
		expect(host.view.playerId()).toBe('b');
	});

	it('Played by: handing your seat to a bot never leaves you acting for it (no race)', async () => {
		const { host, edit } = await fixture();
		await mount(host);
		store.open();
		await flush();
		playedBy('c', 'you').click();
		await flush();
		playedBy('a', 'bot').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('sandbox:control', {
			playerIds: ['c'],
		});
		// The view moves to a seat you still play.
		expect(host.view.playerId()).toBe('c');
		playedBy('c', 'bot').click();
		await flush();
		expect($('.feedback')?.textContent?.trim()).toBe(
			'c is now played by a bot',
		);
		// No seat left: you stay as a read-only spectator.
		expect(host.view.playerId()).toBe('c');
		expect(pressed('c')).toBe('bot');
		// Taking a seat back while spectating views it.
		playedBy('b', 'you').click();
		await flush();
		expect(host.view.playerId()).toBe('b');
	});

	it('switches the viewed seat and shows readable errors in the feedback line', async () => {
		const { host, edit } = await fixture();
		edit.mockResolvedValueOnce({ ok: false, code: 'SANDBOX_PAUSED' });
		await mount(host);
		store.open();
		await flush();
		const viewButtons = $$('[data-view-seat]') as HTMLButtonElement[];
		expect(
			viewButtons.map((b) => b.getAttribute('aria-pressed') === 'true'),
		).toEqual([true, false, false]);
		viewButtons[2].click();
		await flush();
		expect(host.view.setPlayerId).toHaveBeenCalledWith('c');
		$('[data-control="pause"]').click();
		await flush();
		expect($('.feedback.error').textContent?.trim()).toBe(
			'The game is paused.',
		);
		expect($('.feedback.error svg')).not.toBeNull();
	});

	it('auto-follows turns across multiple controlled seats when followTurn is enabled', async () => {
		const fx = await fixture();
		await mount(fx.host);
		store.open();
		await flush();
		playedBy('b', 'you').click();
		await flush();
		expect(fx.host.view.playerId()).toBe('a');
		// Playing a real move advances turn a -> b (both controlled): view follows to b automatically.
		await fx.move('a', 1);
		await flush();
		expect(fx.host.view.playerId()).toBe('b');
		// Quick action "All You" hands every seat to you and disables pause/step.
		$('[data-control="all-you"]').click();
		await flush();
		expect(($('[data-control="pause"]') as HTMLButtonElement).disabled).toBe(
			true,
		);
		expect($('[data-control="pause"]').getAttribute('title')).toBe(
			'All seats are played by you',
		);
	});

	it('shows badges and resets overrides from the pill', async () => {
		const { host } = await fixture();
		await mount(host);
		store.setOverride('network.offline', true);
		store.setOverride('presence.b', 'away');
		await flush();
		expect($('.dot').dataset.state).toBe('offline');
		const reset = $('.overrides');
		expect(reset.textContent?.trim()).toBe('2');
		expect($('.overrides svg')).not.toBeNull();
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
		($('button[aria-label="Next step"]') as HTMLButtonElement).click();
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
		expect(tabs()).toEqual(['Players', 'Inspect']);
		const slotted = document.createElement('div');
		slotted.slot = 'lab';
		mounted?.element.appendChild(slotted);
		await flush();
		expect(tabs()).toEqual(['Players', 'Inspect', 'UI Lab']);
	});

	it('swaps hosts and unmounts cleanly', async () => {
		const first = await fixture();
		const second = await fixture({ sandbox: false });
		await mount(first.host);
		store.open();
		await flush();
		mounted?.setHost(second.host);
		await flush();
		expect(tabs()).toEqual(['Players', 'Inspect']);
		const element = mounted?.element;
		mounted?.destroy();
		mounted = null;
		expect(element?.isConnected).toBe(false);
		expect(document.querySelector('bame-devtools')).toBeNull();
	});

	it('renders Edit sections with match choices, start values and the player picker', async () => {
		const { host, edit } = await fixture();
		await mount(host);
		store.open();
		store.setTab('edit');
		await flush();
		// Built-ins and hidden actions are not listed; groups are sections.
		expect(
			$$('[data-section] .section-title').map((h) => h.textContent),
		).toEqual(['Counter', 'Marks']);
		expect($$('[data-action]').map((a) => a.dataset.action)).toEqual([
			'counter:set',
			'counter:gift',
			'counter:erase',
			'counter:tag',
		]);
		const count = $('#bd-counter-set-count') as HTMLInputElement;
		// The start value follows the match.
		expect(count.value).toBe('0');
		$('[data-action="counter:set"] button[aria-label="Count +1"]').click();
		await flush();
		button('Set').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('counter:set', { count: 1 });
		expect(host.view.get()?.state).toMatchObject({ count: 1 });
		expect($('.feedback').textContent?.trim()).toBe('Set count');
		expect($('.feedback svg')).not.toBeNull();
		// Choices come from the match and are a select; the player comes from the picker.
		const mark = $('#bd-counter-tag-mark') as HTMLSelectElement;
		expect([...mark.options].map((o) => o.textContent?.trim())).toEqual([
			'M1',
			'M2',
		]);
		const subject = $(
			'[data-section="edit:Marks"] #bd-subject',
		) as HTMLSelectElement;
		expect(subject.value).toBe('a');
		expect(subject.options[0]?.textContent?.trim()).toContain('(You)');
		expect(subject.options[1]?.textContent?.trim()).toContain('(Bot)');
		subject.value = 'c';
		subject.dispatchEvent(new Event('change'));
		mark.value = 'm2';
		mark.dispatchEvent(new Event('change'));
		await flush();
		$('[data-action="counter:tag"] button[type="submit"]').click();
		await flush();
		expect(edit).toHaveBeenLastCalledWith('counter:tag', {
			mark: 'm2',
			playerId: 'c',
		});
		expect($('.feedback').textContent?.trim()).toBe('Tag mark · c');
		expect($('.feedback svg')).not.toBeNull();
		$('[data-action="counter:erase"] button').click();
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'picking',
			activeTool: 'counter:erase',
		});
	});

	it('drops edits for one player when the Edit player changes', async () => {
		const { host } = await fixture();
		await mount(host);
		store.open();
		store.setTab('edit');
		await flush();
		// A player field defaults to the Edit tab's player, not the viewer.
		const gift = () => $('#bd-counter-gift-to') as HTMLSelectElement;
		expect(gift().value).toBe('a');
		$('[data-action="counter:set"] button[aria-label="Count +1"]').click();
		const mark = () => $('#bd-counter-tag-mark') as HTMLSelectElement;
		mark().value = 'm2';
		mark().dispatchEvent(new Event('change'));
		await flush();
		expect(($('#bd-counter-set-count') as HTMLInputElement).value).toBe('1');
		expect(mark().value).toBe('m2');
		const subject = $('#bd-subject') as HTMLSelectElement;
		subject.value = 'c';
		subject.dispatchEvent(new Event('change'));
		await flush();
		expect(host.view.playerId()).toBe('a');
		expect(gift().value).toBe('c');
		expect(mark().value).toBe('m1');
		expect(($('#bd-counter-set-count') as HTMLInputElement).value).toBe('0');
	});

	it('forgets drafts, the Edit player and notices when the match is replaced by a new one', async () => {
		const fx = await fixture({ history: true });
		await fx.move('a', 2);
		await mount(fx.host);
		store.open();
		store.setTab('edit');
		await flush();
		const subject = () => $('#bd-subject') as HTMLSelectElement;
		subject().value = 'c';
		subject().dispatchEvent(new Event('change'));
		$('[data-action="counter:set"] button[aria-label="Count +1"]').click();
		await flush();
		expect(($('#bd-counter-set-count') as HTMLInputElement).value).toBe('3');
		button('Set').click();
		await flush();
		expect($('.feedback')).not.toBeNull();
		$('[data-action="counter:set"] button[aria-label="Count +1"]').click();
		await flush();
		await fx.restart();
		await flush();
		expect(subject().value).toBe('a');
		expect(($('#bd-counter-set-count') as HTMLInputElement).value).toBe('0');
		expect($('.feedback')).toBeNull();
	});

	it('docks to a side and resizes, and remembers both', async () => {
		const { host } = await fixture();
		await mount(host);
		store.open();
		await flush();
		const panel = () => $('.panel');
		expect(panel().classList.contains('docked')).toBe(false);
		expect(panel().dataset.side).toBe('right');
		expect(panel().style.getPropertyValue('--bd-width')).toBe('480px');
		$('[data-control="dock"]').click();
		await flush();
		expect(panel().classList.contains('docked')).toBe(true);
		expect(
			document.documentElement.style.getPropertyValue('--bd-dock-right'),
		).toBe('min(480px, 100vw)');
		const handle = $('.resize');
		handle.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
		);
		await flush();
		expect(store.getSnapshot().panelLayout).toEqual({
			docked: true,
			width: 520,
		});
		expect(panel().style.getPropertyValue('--bd-width')).toBe('520px');
		expect(
			document.documentElement.style.getPropertyValue('--bd-dock-right'),
		).toBe('min(520px, 100vw)');
		expect(
			JSON.parse(localStorage.getItem('bame.devtools') ?? '{}').panelLayout,
		).toEqual({ docked: true, width: 520 });
		$('[data-control="minimize"]').click();
		await flush();
		expect(
			document.documentElement.style.getPropertyValue('--bd-dock-right'),
		).toBe('');
	});

	it('hides side-docking and falls back to floating on compact viewports', async () => {
		const { host } = await fixture();
		await mount(host);
		store.open();
		store.setLayout({ docked: true });
		await flush();
		expect($('.panel').classList.contains('docked')).toBe(true);
		expect($('[data-control="dock"]').hidden).toBe(false);

		const originalWidth = window.innerWidth;
		Object.defineProperty(window, 'innerWidth', {
			value: 480,
			configurable: true,
		});
		window.dispatchEvent(new Event('resize'));
		await flush();
		try {
			expect($('.panel').classList.contains('docked')).toBe(false);
			expect($('[data-control="dock"]').hidden).toBe(true);
			expect(
				document.documentElement.style.getPropertyValue('--bd-dock-right'),
			).toBe('');
		} finally {
			Object.defineProperty(window, 'innerWidth', {
				value: originalWidth,
				configurable: true,
			});
			window.dispatchEvent(new Event('resize'));
			await flush();
		}
		expect($('.panel').classList.contains('docked')).toBe(true);
	});

	it('rejects values outside a field’s choices and hides invisible actions', async () => {
		const { host } = await fixture();
		const view = host.view.get() as MatchView<unknown>;
		const { listSandboxActions } = await import('@bame/sandbox');
		expect(listSandboxActions(game, view).map((a) => a.id)).not.toContain(
			'counter:hidden',
		);
		expect(
			await host.sandbox?.edit('counter:tag', { mark: 'nope', playerId: 'a' }),
		).toMatchObject({ ok: false, code: 'SANDBOX_INVALID_PAYLOAD' });
		expect(await host.sandbox?.edit('counter:hidden', {})).toMatchObject({
			ok: false,
			code: 'SANDBOX_UNAVAILABLE',
		});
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
		expect($('[data-control="pause"]')).not.toBeNull();
		expect($$('label.switch').map((l) => l.textContent?.trim())).toEqual([
			'Double adds',
		]);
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
		store.setTab('history');
		await flush();
		const steps = $$('button.step');
		expect(
			steps.map((b) => b.textContent?.replace(/\s+/g, ' ').trim()),
		).toEqual(['#2 b add 3', '#1 Alice add 2', '#0 setup']);
		expect(steps[0].querySelector('.turn-dot.now')).not.toBeNull();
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
		// Panel stays open while scrubbing so diff and speed controls are right there,
		// while live-only tabs are disabled until returning to live.
		expect(($('#bd-tab-players') as HTMLButtonElement).disabled).toBe(true);
		expect(($('#bd-tab-history') as HTMLButtonElement).disabled).toBe(false);
		expect(($('#bd-tab-inspect') as HTMLButtonElement).disabled).toBe(false);
		expect($('[data-section="history:diff"]').textContent).toContain(
			'count: 0 → 2',
		);
		$('[data-control="scrub-speed"]').click();
		expect(store.getSnapshot().timeline.speedMs).toBe(250);
		// Replacing the match takes a second click.
		button('Fork').click();
		await flush();
		expect(loadMatch).not.toHaveBeenCalled();
		button('Replace match?').click();
		await flush();
		expect(loadMatch).toHaveBeenCalledTimes(1);
		expect((await bame.matches.getFull(matchId))?.history).toHaveLength(1);
		expect(store.getSnapshot()).toMatchObject({
			panelMode: 'open',
			timeline: { index: null, preview: null },
		});
		expect($('.feedback').textContent?.trim()).toBe('Forked at #1');
		expect($$('button.step')).toHaveLength(2);
		$$('button.step')[0].click();
		await flush();
		store.returnToLive();
		await flush();
		expect($('[data-section="history:diff"]').textContent).toContain(
			'count: 0 → 2',
		);
		button('Replay check').click();
		await flush();
		expect($('[data-replay-status]').textContent?.trim()).toBe(
			'Replay consistent',
		);
		expect($('[data-replay-status] svg')).not.toBeNull();
		expect($('.feedback')).toBeNull();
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
		expect(presence.value).toBe('away');
		button('Reset network').click();
		await flush();
		expect(store.getSnapshot().overrides).toEqual({});
		expect(presence.value).toBe('');
	});

	it('shows online seat roles, waiting turn state and presence names without sandbox', async () => {
		const fx = await fixture({ sandbox: false, network: true });
		const current = fx.host.view.get();
		if (!current) throw new Error('missing view');
		const waitingView: MatchView<unknown> = {
			...current,
			turn: { ...current.turn, waitingFor: ['a'] },
		};
		const onlineHost: DevtoolsHost = {
			...fx.host,
			label: 'online',
			view: {
				get: () => waitingView,
				subscribe: fx.host.view.subscribe,
				playerId: () => 'a',
				seat: (id) =>
					id === 'a'
						? { name: 'Alice' }
						: id === 'b'
							? { bot: true }
							: { name: 'Cara' },
			},
		};
		await mount(onlineHost);
		store.open();
		await flush();
		expect($$('[role="tab"]').map((t) => t.getAttribute('id'))).toEqual([
			'bd-tab-players',
			'bd-tab-inspect',
			'bd-tab-network',
		]);
		const rowA = seatRow('a');
		expect(rowA.textContent).toContain('Alice');
		expect(rowA.textContent).toContain('You');
		expect(rowA.textContent).toContain('Viewing');
		expect(rowA.querySelector('.turn-pill.waiting')?.textContent?.trim()).toBe(
			'Respond',
		);
		const rowB = seatRow('b');
		expect(rowB.textContent).toContain('Bot');
		expect(rowB.textContent).not.toContain('Viewing');
		const rowC = seatRow('c');
		expect(rowC.textContent).toContain('Cara');
		expect(rowC.textContent).toContain('Human');

		store.setTab('network');
		await flush();
		const alicePresence = $(
			'select[aria-label="Presence of Alice"]',
		) as HTMLSelectElement;
		expect(alicePresence).toBeTruthy();
		alicePresence.value = 'away';
		alicePresence.dispatchEvent(new Event('change'));
		await flush();

		store.setTab('players');
		await flush();
		const dot = seatRow('a').querySelector(
			'.avatar-wrap .presence-dot[data-status="away"]',
		);
		expect(dot).not.toBeNull();
		expect(seatRow('a').querySelector('.seat-info .presence')).toBeNull();
	});

	it('loads authored scenarios for the current seats', async () => {
		const { host, loadMatch, matchId } = await fixture({ history: true });
		await mount(host);
		store.open();
		store.setTab('states');
		await flush();
		expect(
			$('[data-section="states:scenarios"] h3').getAttribute('title'),
		).toContain('Load replaces the current match');
		button('Load').click();
		await flush();
		expect(loadMatch).not.toHaveBeenCalled();
		const armed = $('[data-guard="scenario:big"]');
		expect(armed.dataset.armed).toBe('true');
		// Leaving the tab disarms it.
		store.setTab('players');
		await flush();
		store.setTab('states');
		await flush();
		expect($('[data-guard="scenario:big"]').dataset.armed).toBe('false');
		button('Load').click();
		await flush();
		button('Replace match?').click();
		await flush();
		expect(loadMatch).toHaveBeenCalledWith(
			expect.objectContaining({ id: matchId }),
		);
		expect(host.view.get()?.state).toMatchObject({ count: 42 });
		expect($('.feedback').textContent?.trim()).toBe('Loaded “Big count”');
		// Cancelling the file picker must never leave the panel pending.
		const origCreate = document.createElement.bind(document);
		let createdInput: HTMLInputElement | null = null;
		const spy = vi.spyOn(document, 'createElement').mockImplementation(((
			tag: string,
			options?: ElementCreationOptions,
		) => {
			const el = origCreate(tag, options);
			if (tag === 'input') {
				createdInput = el as HTMLInputElement;
				vi.spyOn(createdInput, 'click').mockImplementation(() => {});
			}
			return el;
		}) as typeof document.createElement);
		try {
			button('Import').click();
			await flush();
			button('Replace match?').click();
			await flush();
			createdInput?.dispatchEvent(new Event('cancel'));
			await flush();
		} finally {
			spy.mockRestore();
		}
		expect((button('Export') as HTMLButtonElement).disabled).toBe(false);
		// Reset to start returns to step #0 (disabled once already at #0).
		button('Reset to start').click();
		await flush();
		button('Replace match?').click();
		await flush();
		expect(host.view.get()?.state).toMatchObject({ count: 0 });
		expect($('.feedback').textContent?.trim()).toBe('Reset to start (#0)');
		expect((button('Reset to start') as HTMLButtonElement).disabled).toBe(true);
		store.setTab('players');
		await flush();
		store.setTab('states');
		await flush();
		expect($('.feedback')).toBeNull();
	});

	it('inspects the shown state: expand, search and changed paths', async () => {
		const { host, move } = await fixture({ history: true });
		await move('a', 2);
		await mount(host);
		store.open();
		store.setTab('inspect');
		await flush();
		// `state` starts expanded; the last step changed `count`.
		const count = $('[data-path="state.count"]');
		expect(count.textContent).toContain('2');
		expect(count.classList.contains('changed')).toBe(true);
		expect($('[data-path="state.marks"]').classList.contains('changed')).toBe(
			false,
		);
		const search = $('input[type="search"]') as HTMLInputElement;
		search.value = 'm2';
		search.dispatchEvent(new Event('input'));
		await flush();
		expect($('.tree').textContent).toContain('state.marks[1]');
		// Jumping from a search match clears the query, opens its ancestors and scrolls to it.
		const scrolled = vi.fn();
		HTMLElement.prototype.scrollIntoView = scrolled;
		($('.jump-path') as HTMLButtonElement).click();
		await flush();
		expect(search.value).toBe('');
		expect($('[data-path="state.marks"]').hasAttribute('open')).toBe(true);
		expect(scrolled).toHaveBeenCalled();
		expect(
			$('[data-path="state.marks[1]"]').classList.contains('focused'),
		).toBe(true);
		// Collapse resets expanded branches back to `state`.
		$('[data-control="inspect-collapse"]').click();
		await flush();
		expect($('[data-path="state.marks"]').hasAttribute('open')).toBe(false);
		// Changed filter keeps only changed paths.
		$('[data-control="inspect-changed"]').click();
		await flush();
		expect($('[data-path="state.count"]')).not.toBeNull();
		expect($('[data-path="state.marks"]')).toBeNull();
		$('[data-control="inspect-changed"]').click();
		await flush();
		// Scrubbing inspects the scrubbed step inside the same panel.
		store.scrub(0, 1);
		await flush();
		expect($('.header .context').textContent).toBe('#0 · Turn 1 · Alice');
		expect($('[data-path="state.count"]').textContent).toContain('0');
	});

	describe('text and languages', () => {
		it('chains host translate, bundled English and humanized codes without comparing strings', async () => {
			const { host, edit } = await fixture();
			const translate = vi.fn((text: Text) =>
				isMessageReference(text) && text.key === 'SANDBOX_PAUSED'
					? 'SANDBOX_PAUSED'
					: undefined,
			);
			edit
				.mockResolvedValueOnce({ ok: false, code: 'SANDBOX_PAUSED' })
				.mockResolvedValueOnce({ ok: false, code: 'TOO_MANY_MARKS' });
			await mount({ ...host, translate });
			store.open();
			await flush();
			// Missing in the host: bundled sandbox English.
			expect(button('Pause bots').getAttribute('title')).toBe(
				'Pause every seat a bot plays',
			);
			$('[data-control="pause"]').click();
			await flush();
			// A translation equal to its key is still a translation.
			expect($('.feedback.error').textContent?.trim()).toBe('SANDBOX_PAUSED');
			expect($('.feedback.error svg')).not.toBeNull();
			expect(translate).toHaveBeenCalledWith({
				ns: 'errors',
				key: 'SANDBOX_PAUSED',
				params: {},
			});
			$('[data-control="pause"]').click();
			await flush();
			expect($('.feedback.error').textContent?.trim()).toBe('Too many marks');
		});

		it('renders the panel in the host locale, falling back to English per key', async () => {
			const { host } = await fixture();
			await mount({
				...host,
				locale: 'es',
				messages: {
					es: {
						devtools: {
							'tab.players': 'Jugadores',
							'players.viewing': 'Viendo',
						},
						sandbox: { 'pause.label': 'Pausar' },
					},
				},
			});
			store.open();
			await flush();
			expect(tabs()).toEqual(['Jugadores', 'Edit', 'Rules', 'Inspect']);
			expect($('[data-view-seat="a"]').textContent?.trim()).toBe('Viendo');
			$('[data-control="pause"]').click();
			await flush();
			expect($('.feedback').textContent?.trim()).toBe('Bots paused');
		});

		it('names seats in message parameters', async () => {
			const { host } = await fixture({ history: true });
			const scenario = defineScenario(game, {
				id: 'owned',
				label: { ns: 'game', key: 'owned', params: { who: { playerId: 'a' } } },
				players: ['a', 'b', 'c'],
				script: [],
			});
			await mount({
				...host,
				scenarios: () => [scenario],
				messages: { en: { game: { owned: 'Owned by {who}' } } },
			});
			store.open();
			store.setTab('states');
			await flush();
			expect($('[data-scenario="owned"] .scenario-text span').textContent).toBe(
				'Owned by Alice',
			);
		});

		it('names the bad field by its label', async () => {
			const { host, edit } = await fixture();
			edit.mockResolvedValueOnce({
				ok: false,
				code: 'SANDBOX_INVALID_PAYLOAD',
				params: { field: 'count' },
			});
			await mount(host);
			store.open();
			store.setTab('edit');
			await flush();
			button('Set').click();
			await flush();
			expect($('.feedback.error').textContent?.trim()).toBe(
				'Invalid edit. · Invalid value: Count',
			);
			expect($('.feedback.error svg')).not.toBeNull();
		});

		it('renders native sandbox settings with entity cards, percent steppers and comma lists', async () => {
			interface SettingsState {
				discardRolls: number[];
				discardFraction: number;
				entities: {
					wood: {
						bankRate: number;
						harborRate: number;
						cost: Record<string, number>;
					};
				};
			}
			const sBase = defineGame({
				name: 'native-settings',
				players: { min: 1, max: 2 },
				setup: (): SettingsState => ({
					discardRolls: [7],
					discardFraction: 0.5,
					entities: { wood: { bankRate: 4, harborRate: 2, cost: { wood: 1 } } },
				}),
				moves: {},
			});
			const sGame = createSandboxGame(
				sBase,
				defineSandboxPlugin<SettingsState>({
					id: 'native',
					configure(ctx, patch) {
						const p = patch as {
							discardRolls?: number[];
							discardFraction?: number;
							entities?: { wood?: Partial<SettingsState['entities']['wood']> };
						};
						if (p.discardRolls) ctx.state.discardRolls = p.discardRolls;
						if (p.discardFraction !== undefined)
							ctx.state.discardFraction = p.discardFraction;
						if (p.entities?.wood)
							Object.assign(ctx.state.entities.wood, p.entities.wood);
					},
					settings(view) {
						return [
							{
								key: 'discardRolls',
								path: ['discardRolls'],
								group: 'General',
								label: 'Discard rolls',
								type: 'list',
								meta: { itemType: 'number' },
								value: view.state.discardRolls,
							},
							{
								key: 'discardFraction',
								path: ['discardFraction'],
								group: 'General',
								label: 'Discard share',
								...numberField({
									min: 0,
									max: 1,
									integer: false,
									step: 5,
									unit: 'percent',
								}),
								value: view.state.discardFraction,
							},
							{
								key: 'wood:bankRate',
								path: ['entities', 'wood', 'bankRate'],
								group: 'Economy',
								subgroup: 'Wood',
								label: 'Bank rate',
								...numberField({ min: 1 }),
								value: view.state.entities.wood.bankRate,
							},
							{
								key: 'wood:harborRate',
								path: ['entities', 'wood', 'harborRate'],
								group: 'Economy',
								subgroup: 'Wood',
								label: 'Harbor rate',
								...numberField({ min: 1 }),
								value: view.state.entities.wood.harborRate,
							},
							{
								key: 'wood:cost',
								path: ['entities', 'wood', 'cost'],
								group: 'Economy',
								subgroup: 'Wood',
								label: 'Cost',
								type: 'counts',
								choices: [{ value: 'wood', label: 'Wood' }],
								value: view.state.entities.wood.cost,
							},
						];
					},
				}),
			);
			const sBame = createBame({ games: [sGame] });
			const lobby = await sBame.lobbies.create({
				userId: 'a',
				game: sGame.name,
			});
			const match = await sBame.lobbies.start({
				userId: 'a',
				lobbyId: lobby.id,
			});
			let current = (await sBame.matches.get(
				match.id,
				'a',
			)) as MatchView<unknown>;
			const listeners = new Set<() => void>();
			const refresh = async () => {
				current = (await sBame.matches.get(
					match.id,
					'a',
				)) as MatchView<unknown>;
				for (const listener of listeners) listener();
			};
			const edit = vi.fn(async (id: string, payload?: unknown) => {
				const res = await sBame.matches.move({
					userId: 'a',
					matchId: match.id,
					move: 'sandboxEdit',
					args: payload === undefined ? [id] : [id, payload],
				});
				await refresh();
				return res.ok
					? { ok: true as const }
					: { ok: false as const, code: res.code };
			});
			await mount({
				label: 'local',
				view: {
					get: () => current,
					subscribe: (listener) => {
						listeners.add(listener);
						return () => listeners.delete(listener);
					},
					playerId: () => 'a',
					setPlayerId: () => {},
				},
				sandbox: { game: sGame, edit },
			});
			store.open();
			store.setTab('rules');
			await flush();

			// Comma list renders "7" and Apply stays hidden until edited.
			const rollsInput = $('#bd-setting-discardRolls') as HTMLInputElement;
			const generalCard = $('[data-setting="discardRolls"]').closest(
				'form',
			) as HTMLFormElement;
			const generalApply = () =>
				generalCard.querySelector<HTMLButtonElement>('button[type="submit"]');
			expect(rollsInput.value).toBe('7');
			expect(generalApply()).toBeNull();
			rollsInput.value = '7, 11';
			rollsInput.dispatchEvent(new Event('input'));
			await flush();
			expect(generalApply()?.disabled).toBe(false);
			generalApply()!.click();
			await flush();
			expect(edit).toHaveBeenLastCalledWith('sandbox:configure', {
				discardRolls: [7, 11],
			});
			expect(generalApply()).toBeNull();

			// Percent 0.5 displays as 50% and steps by 5% -> 0.55.
			const shareInput = $('#bd-setting-discardFraction') as HTMLInputElement;
			expect(shareInput.value).toBe('50');
			$(
				'[data-setting="discardFraction"] button[aria-label="Discard share +5"]',
			).click();
			await flush();
			expect(shareInput.value).toBe('55');
			generalApply()!.click();
			await flush();
			expect(edit).toHaveBeenLastCalledWith('sandbox:configure', {
				discardFraction: 0.55,
			});

			// Economy group starts collapsed (only first group open); expanding it shows the Wood entity card.
			$('[data-section="rules:group:Economy"] summary').click();
			await flush();
			const woodCard = $('[data-entity="Wood"]');
			expect(woodCard.querySelector('.counts-all')).toBeNull();
			const entityApply = () =>
				woodCard.querySelector<HTMLButtonElement>('button[type="submit"]');
			expect(entityApply()).toBeNull();
			(
				woodCard.querySelector(
					'[data-setting="wood:bankRate"] button[aria-label="Bank rate +1"]',
				) as HTMLButtonElement
			).click();
			await flush();
			expect(entityApply()?.disabled).toBe(false);
			entityApply()!.click();
			await flush();
			expect(edit).toHaveBeenLastCalledWith('sandbox:configure', {
				entities: { wood: { bankRate: 5 } },
			});
		});

		it('renders declarative Lab groups with subgroups, settings, and collapses on collapse-preview triggers and edits', async () => {
			let scenario = 'live';
			let diceOpen = false;
			let die1 = 3;
			let speedMs = 240;
			let actor = 'a';
			const listeners = new Set<() => void>();
			const current = {
				id: 'lab-match',
				version: 1,
				status: 'active',
				playerId: 'a',
				players: [{ id: 'a' }, { id: 'b' }],
				state: {
					sandbox: {
						paused: false,
						controlled: ['a'],
						editors: 'all',
						stepBudget: 0,
						plugins: ['labgame'],
						options: {},
					},
				},
				turn: { number: 1, currentPlayerId: 'a' },
			};
			const notify = () => {
				for (const listener of listeners) listener();
			};
			const labBase = defineGame({
				name: 'lab-preview-test',
				players: { min: 1, max: 2 },
				setup: () => ({}),
				moves: {},
			});
			const labGame = createSandboxGame(
				labBase,
				defineSandboxPlugin({
					id: 'labgame',
					actions: [
						defineSandboxAction({
							id: 'labgame:boom',
							label: 'Boom',
							behavior: 'collapse-preview',
							fields: {},
							execute() {},
						}),
					],
				}),
			);

			const buildLab = () => ({
				groups: [
					{
						id: 'table',
						label: 'Table states',
						defaultOpen: true,
						triggers: [
							{
								id: 's1',
								label: 'First settlement',
								subgroup: 'Setup',
								active: scenario === 's1',
								behavior: 'stay-open' as const,
							},
						],
						settings: [
							{
								key: 'actor',
								label: 'Turn holder',
								type: 'target' as const,
								target: 'player' as const,
								value: actor,
							},
						],
						reset:
							scenario !== 'live' ? { label: 'Return to live' } : undefined,
					},
					{
						id: 'dice',
						label: 'Dice',
						defaultOpen: true,
						busy: diceOpen,
						triggers: [
							{
								id: 'play',
								label: 'Play animation',
								behavior: 'collapse-preview' as const,
								active: diceOpen,
							},
						],
						settings: [
							{
								key: 'die1',
								label: 'First die',
								type: 'number' as const,
								min: 1,
								max: 6,
								integer: true,
								value: die1,
							},
							{
								key: 'time',
								label: 'Seek',
								type: 'range' as const,
								min: 0,
								max: 1000,
								step: 20,
								value: speedMs,
							},
						],
						reset: diceOpen ? { label: 'Close' } : undefined,
					},
				],
				onTrigger(groupId: string, triggerId: string) {
					if (groupId === 'table') {
						scenario = scenario === triggerId ? 'live' : triggerId;
					} else if (groupId === 'dice' && triggerId === 'play') {
						diceOpen = true;
					}
					notify();
				},
				onSettingChange(groupId: string, key: string, value: unknown) {
					if (groupId === 'table' && key === 'actor') actor = String(value);
					if (groupId === 'dice' && key === 'die1') die1 = Number(value);
					if (groupId === 'dice' && key === 'time') speedMs = Number(value);
					notify();
				},
				onReset(groupId: string) {
					if (groupId === 'table') scenario = 'live';
					if (groupId === 'dice') diceOpen = false;
					notify();
				},
			});

			await mount({
				label: 'local',
				view: {
					get: () => current,
					subscribe: (listener) => {
						listeners.add(listener);
						return () => listeners.delete(listener);
					},
					playerId: () => 'a',
					setPlayerId: () => {},
				},
				sandbox: {
					game: labGame,
					edit: async () => ({ ok: true }),
				},
				get lab() {
					return buildLab();
				},
			});
			store.open();
			store.setTab('lab');
			await flush();

			// Subgroups and player select options with (You)/(Bot) render cleanly.
			expect(
				$('[data-section="lab:table"] .subgroup h3')?.textContent?.trim(),
			).toBe('Setup');
			const actorSelect = $('#bd-lab-table-actor') as HTMLSelectElement;
			expect(actorSelect.options[0]?.textContent?.trim()).toContain('(You)');
			expect(actorSelect.options[1]?.textContent?.trim()).toContain('(Bot)');

			// stay-open trigger keeps the panel open and shows the card header reset button.
			$('[data-lab-trigger="table:s1"]').click();
			await flush();
			expect(store.getSnapshot().panelMode).toBe('open');
			expect($('[data-lab-reset="table"]')).not.toBeNull();

			// collapse-preview trigger collapses panel to the preview bar & pauses bots (busy).
			$('[data-lab-trigger="dice:play"]').click();
			await flush();
			expect(store.getSnapshot().panelMode).toBe('previewing');
			expect(store.getSnapshot().busy).toBe(true);
			expect($('.preview-bar')?.textContent).toContain('Play animation');

			// Closing the preview via the bar's Close button triggers onReset and restores open panel.
			const stopBtn = $('.preview-bar button.primary') as HTMLButtonElement;
			stopBtn.click();
			await flush();
			expect(diceOpen).toBe(false);
			expect(store.getSnapshot().panelMode).toBe('open');

			// Auto-restore works too when group.busy flips back to false on its own.
			$('[data-lab-trigger="dice:play"]').click();
			await flush();
			expect(store.getSnapshot().panelMode).toBe('previewing');
			diceOpen = false;
			notify();
			await flush();
			expect(store.getSnapshot().panelMode).toBe('open');

			// SandboxBehavior 'collapse-preview' in Edit tab also collapses to the preview bar.
			store.setTab('edit');
			await flush();
			$('[data-action="labgame:boom"] button').click();
			await flush();
			expect(store.getSnapshot().panelMode).toBe('previewing');
			($('.preview-bar button') as HTMLButtonElement).click();
			await flush();
			expect(store.getSnapshot().panelMode).toBe('open');
		});

		it('ships complete Spanish locale pack and resolves regional locales', async () => {
			const enDict = devtoolsMessages.en.devtools;
			const esDict = devtoolsMessagesEs.es.devtools;
			expect(Object.keys(esDict).sort()).toEqual(Object.keys(enDict).sort());
			const placeholders = (text: string) =>
				[...text.matchAll(/\{([a-zA-Z0-9_.-]+)\}/g)]
					.map((m) => m[1])
					.sort();
			for (const key of Object.keys(enDict) as (keyof typeof enDict)[]) {
				expect(esDict[key].trim()).not.toBe('');
				expect(placeholders(esDict[key])).toEqual(placeholders(enDict[key]));
			}

			const { host } = await fixture({ history: true });
			await mount({
				...host,
				locale: 'es-ES',
				messages: devtoolsMessagesEs,
			});
			store.open();
			await flush();
			expect(tabs()).toEqual([
				'Jugadores',
				'Editar',
				'Reglas',
				'Estados',
				'Historial',
				'Inspector',
			]);
		});
	});
});
