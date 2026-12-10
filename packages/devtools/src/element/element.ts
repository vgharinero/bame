import { type MatchView, viewFor } from '@bame/core';
import {
	createMessageLookup,
	isMessageReference,
	type MessageCatalogs,
	type Text,
	type Translate,
} from '@bame/core/patterns';
import { createTimeline } from '@bame/core/replay';
import {
	isSandboxState,
	listSandboxActions,
	type SandboxActionDescriptor,
	type SandboxSlice,
	sandboxMessages,
} from '@bame/sandbox';
import { html, nothing, render, type TemplateResult } from 'lit-html';
import { NETWORK_OVERRIDES } from '../network.js';
import {
	DEVTOOLS_TABS,
	type DevtoolsCorner,
	type DevtoolsPanelMode,
	type DevtoolsSnapshot,
	type DevtoolsStore,
	type DevtoolsTab,
	PANEL_MAX_WIDTH,
	PANEL_MIN_WIDTH,
} from '../store.js';
import type {
	EditError,
	LoadedTimeline,
	TabContext,
	UiState,
} from './context.js';
import type { DevtoolsHost } from './host.js';
import { SLOTTED_STYLES, STYLES } from './styles.js';

const SLOTTED_STYLE_ID = 'bame-devtools-slotted';

import {
	type DevtoolsMessageKey,
	devtoolsMessages,
	mergeMessageCatalogs,
	nameSeats,
} from './messages.js';
import { editSubject, editTab } from './tabs/edit.js';
import { fork, historyTab, play } from './tabs/history.js';
import { inspectTab } from './tabs/inspect.js';
import { labTab } from './tabs/lab.js';
import { networkTab } from './tabs/network.js';
import {
	actingSeats as currentActingSeats,
	playersTab,
} from './tabs/players.js';
import { rulesTab } from './tabs/rules.js';
import {
	checkIcon,
	confirmButton,
	crossIcon,
	describeError,
	feedback,
	flagIcon,
	reasonText,
	targetIcon,
} from './tabs/shared.js';
import { statesTab } from './tabs/states.js';

export const DEFAULT_TAG_NAME = 'bame-devtools';

const FALLBACK_LOCALE = 'en';
const TIMELINE_TABS: ReadonlySet<DevtoolsTab> = new Set(['history', 'inspect']);
const COMPACT_WIDTH_PX = 640;

const isCompactViewport = () =>
	typeof window !== 'undefined' && window.innerWidth <= COMPACT_WIDTH_PX;

/** Public surface of the element instance (beyond `HTMLElement`). */
export interface DevtoolsElement extends HTMLElement {
	store: DevtoolsStore | null;
	host: DevtoolsHost | null;
	/** Render synchronously (renders are otherwise batched in a microtask). */
	render(): void;
}

const isTyping = (event: KeyboardEvent) =>
	event
		.composedPath()
		.some(
			(target) =>
				target instanceof HTMLElement &&
				(target.isContentEditable ||
					['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)),
		);

const reason = (available: SandboxActionDescriptor['available']) =>
	available === true
		? (true as const)
		: available === false
			? 'unavailable'
			: typeof available === 'string'
				? available
				: available.code;

const errorOf = (action: string, error: unknown): EditError => ({
	action,
	code:
		(error as { code?: string })?.code ??
		(error instanceof Error ? error.message : String(error)),
});

function nearestCorner(x: number, y: number): DevtoolsCorner {
	const top = y < window.innerHeight / 2;
	const left = x < window.innerWidth / 2;
	return `${top ? 'top' : 'bottom'}-${left ? 'left' : 'right'}`;
}

function dockIcon(side: 'left' | 'right', docked: boolean) {
	if (docked) {
		return html`<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<rect x="2" y="2.5" width="12" height="11" rx="1.75" />
			<rect x="6.5" y="6" width="5.5" height="5" rx="1" fill="currentColor" fill-opacity="0.25" />
		</svg>`;
	}
	const barX = side === 'left' ? 3.5 : 9.5;
	const splitX = side === 'left' ? 6.5 : 9.5;
	return html`<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<rect x="2" y="2.5" width="12" height="11" rx="1.75" />
		<rect x=${barX} y="3.5" width="3" height="9" rx="0.5" fill="currentColor" fill-opacity="0.25" stroke="none" />
		<line x1=${splitX} y1="2.5" x2=${splitX} y2="13.5" />
	</svg>`;
}

function heightIcon(tall: boolean) {
	if (tall) {
		return html`<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<line x1="3" y1="2.5" x2="13" y2="2.5" />
			<line x1="3" y1="13.5" x2="13" y2="13.5" />
			<polyline points="5.5,5.5 8,7.5 10.5,5.5" />
			<polyline points="5.5,10.5 8,8.5 10.5,10.5" />
		</svg>`;
	}
	return html`<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<line x1="3" y1="2.5" x2="13" y2="2.5" />
		<line x1="3" y1="13.5" x2="13" y2="13.5" />
		<polyline points="5.5,6.5 8,4.5 10.5,6.5" />
		<polyline points="5.5,9.5 8,11.5 10.5,9.5" />
		<line x1="8" y1="4.5" x2="8" y2="11.5" />
	</svg>`;
}

function minimizeIcon() {
	return html`<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
		<line x1="3.5" y1="8" x2="12.5" y2="8" />
	</svg>`;
}

function pauseIcon(size = 12) {
	return html`<svg width=${size} height=${size} viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
		<rect x="2.5" y="2" width="2.5" height="8" rx="0.6" />
		<rect x="7" y="2" width="2.5" height="8" rx="0.6" />
	</svg>`;
}

function playIcon(size = 12) {
	return html`<svg width=${size} height=${size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
		<path d="M4.5 3.25a.6.6 0 0 1 .9-.52l8 4.75a.6.6 0 0 1 0 1.04l-8 4.75a.6.6 0 0 1-.9-.52V3.25z" />
	</svg>`;
}

function stepIcon() {
	return html`<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
		<path d="M3 3.5a.55.55 0 0 1 .84-.47l6.2 4.5a.55.55 0 0 1 0 .94l-6.2 4.5A.55.55 0 0 1 3 12.5v-9z" />
		<rect x="11.5" y="3" width="2" height="10" rx="0.6" />
	</svg>`;
}

function stepBackIcon() {
	return html`<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
		<rect x="2.5" y="3" width="2" height="10" rx="0.6" />
		<path d="M13 3.5a.55.55 0 0 0-.84-.47l-6.2 4.5a.55.55 0 0 0 0 .94l6.2 4.5a.55.55 0 0 0 .84-.47v-9z" />
	</svg>`;
}

function popoutIcon() {
	return html`<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<rect x="2" y="2.5" width="12" height="11" rx="1.75" />
		<rect x="4" y="9" width="8" height="2.5" rx="0.75" fill="currentColor" fill-opacity="0.35" />
	</svg>`;
}

function panelExpandIcon() {
	return html`<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<rect x="2" y="2.5" width="12" height="11" rx="1.75" />
		<line x1="2" y1="6" x2="14" y2="6" />
	</svg>`;
}

const SCRUB_SPEEDS = [
	{ label: '0.5×', ms: 1000 },
	{ label: '1×', ms: 500 },
	{ label: '2×', ms: 250 },
	{ label: '4×', ms: 125 },
] as const;

function speedPreset(ms: number) {
	return SCRUB_SPEEDS.reduce((best, entry) =>
		Math.abs(entry.ms - ms) < Math.abs(best.ms - ms) ? entry : best,
	);
}

function nextSpeed(ms: number) {
	const current = speedPreset(ms);
	const idx = SCRUB_SPEEDS.indexOf(current);
	return SCRUB_SPEEDS[(idx + 1) % SCRUB_SPEEDS.length];
}

/** Built lazily so importing the module never touches DOM globals. */
export function createDevtoolsElementClass(): CustomElementConstructor {
	return class BameDevtoolsElement
		extends HTMLElement
		implements DevtoolsElement
	{
		#store: DevtoolsStore | null = null;
		#host: DevtoolsHost | null = null;
		#unwire: (() => void)[] = [];
		#dock: HTMLDivElement;
		#scheduled = false;
		#pending = false;
		#error: EditError | null = null;
		#ui: UiState = {
			drafts: {},
			touched: {},
			subject: null,
			sections: {},
			inspect: {
				open: new Set(['state']),
				query: '',
				changedOnly: false,
				copied: null,
				focusPath: null,
				focusedPath: null,
			},
			tall: false,
			selected: null,
			scrubMini: false,
			replayCheck: null,
			followTurn: true,
			notice: null,
			noticeOk: false,
			confirm: null,
			preview: null,
		};
		/** Match id the element-local state belongs to (drafts, subject, ...). */
		#matchId: string | null = null;
		#lastTurnKey: string | null = null;
		#resize: { id: number; x: number; width: number; sign: 1 | -1 } | null =
			null;
		#compact = isCompactViewport();
		#timeline: LoadedTimeline | null = null;
		#loadingTimeline: string | null = null;
		#generation = 0;
		#previewKey: string | null = null;
		#lastTab: DevtoolsTab | null = null;
		#lastMode: DevtoolsPanelMode | null = null;
		#drag: { id: number; x: number; y: number; moved: boolean } | null = null;
		#suppressClick = false;
		#playback: ReturnType<typeof setTimeout> | null = null;
		#followTimer: ReturnType<typeof setTimeout> | null = null;
		#noticeTimer: ReturnType<typeof setTimeout> | null = null;
		#observer: MutationObserver | null = null;
		#catalog: {
			locale: string;
			messages: MessageCatalogs | undefined;
			lookup: Translate;
		} | null = null;

		constructor() {
			super();
			const root = this.attachShadow({ mode: 'open' });
			const style = document.createElement('style');
			style.textContent = STYLES;
			this.#dock = document.createElement('div');
			this.#dock.className = 'dock';
			root.append(style, this.#dock);
		}

		get store() {
			return this.#store;
		}
		set store(store: DevtoolsStore | null) {
			if (store === this.#store) return;
			this.#store = store;
			this.#rewire();
		}
		get host() {
			return this.#host;
		}
		set host(host: DevtoolsHost | null) {
			if (host === this.#host) return;
			this.#generation += 1;
			this.#pending = false;
			this.#loadingTimeline = null;
			this.#host = host;
			this.#error = null;
			this.#timeline = null;
			this.#resetMatchState();
			this.#matchId = null;
			this.#rewire();
		}

		#clearNotice() {
			if (this.#noticeTimer !== null) {
				clearTimeout(this.#noticeTimer);
				this.#noticeTimer = null;
			}
			this.#ui.notice = null;
			this.#ui.noticeOk = false;
		}

		#setNotice(text: string, ok = false) {
			if (this.#noticeTimer !== null) clearTimeout(this.#noticeTimer);
			this.#ui.notice = text;
			this.#ui.noticeOk = ok;
			this.#noticeTimer = setTimeout(() => {
				this.#noticeTimer = null;
				if (this.#ui.notice !== text) return;
				this.#ui.notice = null;
				this.#ui.noticeOk = false;
				this.#schedule();
			}, 3500);
		}

		/** Forget everything tied to one match (a new host or a new match id). */
		#resetMatchState() {
			this.#ui.drafts = {};
			this.#ui.touched = {};
			this.#ui.subject = null;
			this.#ui.selected = null;
			this.#ui.scrubMini = false;
			this.#ui.replayCheck = null;
			this.#ui.inspect.changedOnly = false;
			this.#ui.inspect.copied = null;
			this.#ui.inspect.focusPath = null;
			this.#ui.inspect.focusedPath = null;
			this.#clearNotice();
			this.#ui.confirm = null;
			this.#ui.preview = null;
			this.#lastTurnKey = null;
			if (this.#followTimer !== null) {
				clearTimeout(this.#followTimer);
				this.#followTimer = null;
			}
		}

		connectedCallback() {
			if (!document.getElementById(SLOTTED_STYLE_ID)) {
				const slotted = document.createElement('style');
				slotted.id = SLOTTED_STYLE_ID;
				slotted.textContent = SLOTTED_STYLES;
				document.head.append(slotted);
			}
			window.addEventListener('keydown', this.#onKey);
			window.addEventListener('resize', this.#onResize);
			this.#compact = isCompactViewport();
			this.#observer = new MutationObserver(() => this.#schedule());
			// Slot-backed tabs appear when the host adds slotted children.
			this.#observer.observe(this, { childList: true });
			this.#rewire();
		}

		disconnectedCallback() {
			this.#generation += 1;
			this.#pending = false;
			this.#loadingTimeline = null;
			window.removeEventListener('keydown', this.#onKey);
			window.removeEventListener('resize', this.#onResize);
			this.#dragCancel();
			this.#resizeEnd();
			this.#syncViewportInset(false, 'right', 0);
			this.#observer?.disconnect();
			this.#observer = null;
			this.#stopPlayback();
			if (this.#followTimer !== null) {
				clearTimeout(this.#followTimer);
				this.#followTimer = null;
			}
			if (this.#noticeTimer !== null) {
				clearTimeout(this.#noticeTimer);
				this.#noticeTimer = null;
			}
			for (const off of this.#unwire.splice(0)) off();
		}

		#rewire() {
			for (const off of this.#unwire.splice(0)) off();
			if (!this.isConnected) return;
			if (this.#store)
				this.#unwire.push(this.#store.subscribe(() => this.#schedule()));
			if (this.#host)
				this.#unwire.push(this.#host.view.subscribe(() => this.#schedule()));
			this.render();
		}

		#schedule() {
			if (this.#scheduled) return;
			this.#scheduled = true;
			queueMicrotask(() => {
				this.#scheduled = false;
				this.render();
			});
		}

		#onResize = () => {
			const next = isCompactViewport();
			if (next === this.#compact) return;
			this.#compact = next;
			this.#schedule();
		};

		#onKey = (event: KeyboardEvent) => {
			const store = this.#store;
			if (!store || event.defaultPrevented) return;
			const { panelMode } = store.getSnapshot();
			if (
				event.key === 'D' &&
				event.shiftKey &&
				!event.ctrlKey &&
				!event.metaKey &&
				!event.altKey &&
				!isTyping(event)
			) {
				event.preventDefault();
				if (panelMode === 'minimized') store.open();
				else store.minimize();
				return;
			}
			if (event.key !== 'Escape') return;
			if (panelMode === 'picking') {
				event.preventDefault();
				store.endPick();
			} else if (panelMode === 'previewing') {
				event.preventDefault();
				this.#stopPreview(store);
			} else if (panelMode === 'scrubbing') {
				event.preventDefault();
				store.returnToLive();
			} else if (
				panelMode === 'open' &&
				// The game owns Escape unless focus is inside the devtools.
				event
					.composedPath()
					.includes(this)
			) {
				event.preventDefault();
				store.minimize();
			}
		};

		/** Bundled catalogs (panel, sandbox, host additions) for the host's locale. */
		#bundled(): Translate {
			const locale = this.#host?.locale ?? FALLBACK_LOCALE;
			const messages = this.#host?.messages;
			const cached = this.#catalog;
			if (cached?.locale === locale && cached.messages === messages)
				return cached.lookup;
			const lookup = createMessageLookup(
				mergeMessageCatalogs(devtoolsMessages, sandboxMessages, messages),
				{ locale, fallbackLocale: FALLBACK_LOCALE },
			);
			this.#catalog = { locale, messages, lookup };
			return lookup;
		}

		#seatName = (id: string) => this.#host?.view.seat?.(id)?.name ?? id;

		#lookup = (text: Text): string | undefined => {
			const named = nameSeats(text, this.#seatName);
			try {
				const out = this.#host?.translate?.(named);
				if (out !== undefined) return out;
			} catch {
				// A failing host lookup counts as a miss.
			}
			return this.#bundled()(named);
		};

		#text = (text: Text): string =>
			this.#lookup(text) ?? (isMessageReference(text) ? text.key : text);

		#msg = (
			key: DevtoolsMessageKey,
			params?: Record<string, string | number>,
		): string => this.#bundled()({ ns: 'devtools', key, params }) ?? key;

		#view(): MatchView<unknown> | null {
			try {
				return this.#host?.view.get() ?? null;
			} catch {
				return null;
			}
		}

		#hasSlot(name: string) {
			for (const child of this.children)
				if (child.getAttribute('slot') === name) return true;
			return false;
		}

		#tabs(): DevtoolsTab[] {
			const host = this.#host;
			if (!host) return [];
			const has: Record<DevtoolsTab, boolean> = {
				players: true,
				edit: Boolean(host.sandbox),
				rules: Boolean(host.sandbox) || this.#hasSlot('rules'),
				states: Boolean(host.scenarios) || Boolean(host.history),
				history: Boolean(host.history),
				inspect: true,
				lab: Boolean(host.lab) || this.#hasSlot('lab'),
				network: Boolean(host.network),
			};
			return DEVTOOLS_TABS.filter((tab) => has[tab]);
		}

		#run(action: string, task: () => Promise<unknown>) {
			if (this.#pending) return;
			const gen = this.#generation;
			this.#pending = true;
			this.#error = null;
			this.#clearNotice();
			this.#schedule();
			void task()
				.catch((error: unknown) => {
					if (gen !== this.#generation) return;
					this.#error = errorOf(action, error);
				})
				.finally(() => {
					if (gen !== this.#generation) return;
					this.#pending = false;
					this.#schedule();
				});
		}

		#edit(
			actionId: string,
			payload: unknown,
			// biome-ignore lint/suspicious/noConfusingVoidType: optional feedback
			then: (() => string | void) | undefined,
			label: string,
		) {
			const sandbox = this.#host?.sandbox;
			if (!sandbox) return;
			this.#run(actionId, async () => {
				const outcome = await sandbox.edit(actionId, payload);
				if (outcome.ok) {
					const text = then?.();
					this.#setNotice(
						typeof text === 'string'
							? text
							: this.#msg('feedback.done', { action: label }),
						true,
					);
				} else
					this.#error = {
						action: actionId,
						code: outcome.code ?? outcome.error ?? 'ERROR',
						...(outcome.params ? { params: outcome.params } : {}),
					};
			});
		}

		/**
		 * Side effects that follow the store and the match: clear tab-scoped
		 * notices, load the timeline, publish the scrubbed view, drive playback.
		 * Runs before every render; may update the store (which schedules
		 * another render).
		 */
		#sync(store: DevtoolsStore) {
			const snapshot = store.getSnapshot();
			if (snapshot.panelTab !== this.#lastTab) {
				this.#lastTab = snapshot.panelTab;
				this.#clearNotice();
				this.#ui.confirm = null;
			}
			if (snapshot.panelMode !== 'scrubbing') {
				this.#ui.scrubMini = false;
				if (
					this.#lastMode === 'scrubbing' &&
					this.#ui.selected !== null &&
					this.#timeline &&
					this.#ui.selected < this.#timeline.timeline.length
				) {
					this.#ui.selected = null;
				}
			} else if (snapshot.timeline.index !== null) {
				this.#ui.selected = snapshot.timeline.index;
			}
			this.#lastMode = snapshot.panelMode;
			const view = this.#view();
			// A new match (e.g. a restart): drafts and picks of the old one don't apply.
			if (view && view.id !== this.#matchId) {
				if (this.#matchId !== null) this.#resetMatchState();
				this.#matchId = view.id;
			}
			this.#syncTimeline(snapshot, view);
			if (
				this.#timeline &&
				this.#ui.replayCheck &&
				this.#ui.replayCheck.key !== this.#timeline.key
			) {
				this.#ui.replayCheck = null;
			}
			this.#syncPreview(snapshot);
			this.#syncPlayback(store.getSnapshot());
			this.#syncLab(store, store.getSnapshot());
		}

		#isLabGroupActive(groupId: string) {
			const group = this.#host?.lab?.groups.find((g) => g.id === groupId);
			if (!group) return false;
			return Boolean(
				group.busy ||
					group.triggers?.some(
						(t) => t.active && t.behavior === 'collapse-preview',
					),
			);
		}

		#stopPreview(store: DevtoolsStore) {
			const preview = this.#ui.preview;
			this.#ui.preview = null;
			if (preview?.groupId) this.#host?.lab?.onReset?.(preview.groupId);
			store.endPreview();
		}

		#syncLab(store: DevtoolsStore, snapshot: DevtoolsSnapshot) {
			const lab = this.#host?.lab;
			const busy = Boolean(lab?.groups.some((g) => g.busy));
			store.setBusy('lab:busy', busy);
			if (snapshot.panelMode !== 'previewing') {
				this.#ui.preview = null;
				return;
			}
			const preview = this.#ui.preview;
			if (!preview?.groupId) return;
			const active = this.#isLabGroupActive(preview.groupId);
			if (active) {
				preview.sawActive = true;
			} else if (preview.sawActive) {
				this.#ui.preview = null;
				store.endPreview();
			}
		}

		/** Load (or refresh) the timeline when the match changed and it is needed. */
		#syncTimeline(snapshot: DevtoolsSnapshot, view: MatchView<unknown> | null) {
			const history = this.#host?.history;
			const needed =
				snapshot.panelMode === 'scrubbing' ||
				(snapshot.panelMode === 'open' &&
					(snapshot.panelTab === 'history' ||
						snapshot.panelTab === 'inspect' ||
						snapshot.panelTab === 'states'));
			if (!history || !view || !needed) return;
			const key = `${view.id}:${view.version}`;
			if (this.#timeline?.key === key || this.#loadingTimeline === key) return;
			const gen = this.#generation;
			this.#loadingTimeline = key;
			history
				.getMatch()
				.then((match) => {
					if (gen !== this.#generation || this.#loadingTimeline !== key) return;
					this.#timeline = match
						? { key, match, timeline: createTimeline(history.game, match) }
						: null;
				})
				.catch((error: unknown) => {
					if (gen !== this.#generation) return;
					this.#error = errorOf('timeline', error);
				})
				.finally(() => {
					if (gen !== this.#generation) return;
					if (this.#loadingTimeline === key) this.#loadingTimeline = null;
					this.#schedule();
				});
		}

		/** Publish the scrubbed view through the store for the game to render. */
		#syncPreview(snapshot: DevtoolsSnapshot) {
			const { index } = snapshot.timeline;
			const loaded = this.#timeline;
			const history = this.#host?.history;
			if (
				snapshot.panelMode !== 'scrubbing' ||
				index === null ||
				!loaded ||
				!history
			) {
				this.#previewKey = null;
				return;
			}
			const viewer = this.#host?.view.playerId() ?? null;
			const key = `${loaded.key}:${index}:${viewer}`;
			if (key === this.#previewKey) return;
			this.#previewKey = key;
			try {
				this.#store?.setPreview(
					viewFor(history.game, loaded.timeline.at(index), viewer),
				);
			} catch (error) {
				this.#error = errorOf('preview', error);
			}
		}

		#syncViewportInset(docked: boolean, side: 'left' | 'right', width: number) {
			const root = document.documentElement.style;
			if (!docked) {
				root.removeProperty('--bd-dock-left');
				root.removeProperty('--bd-dock-right');
				return;
			}
			const inset = `min(${width}px, 100vw)`;
			root.setProperty('--bd-dock-left', side === 'left' ? inset : '0px');
			root.setProperty('--bd-dock-right', side === 'right' ? inset : '0px');
		}

		render() {
			const store = this.#store;
			const host = this.#host;
			if (!store || !host || !this.isConnected) {
				this.#syncViewportInset(false, 'right', 0);
				render(nothing, this.#dock);
				return;
			}
			this.#sync(store);
			const snapshot = store.getSnapshot();
			this.#dock.dataset.corner = snapshot.corner;
			const view = this.#view();
			let actions: SandboxActionDescriptor[] = [];
			if (host.sandbox && view)
				try {
					actions = listSandboxActions(host.sandbox.game, view, {
						subject: editSubject({ ui: this.#ui, view }),
					});
				} catch {
					// Not a sandbox game (or not a sandbox view): no editor actions.
				}
			const byId = new Map(actions.map((a) => [a.id, a]));
			const ctx: TabContext = {
				host,
				store,
				snapshot,
				view,
				sandbox:
					host.sandbox && view && isSandboxState(view.state)
						? (view.state.sandbox as SandboxSlice)
						: null,
				actions,
				ui: this.#ui,
				pending: this.#pending,
				error: this.#error,
				timeline: this.#timeline,
				availability: (id) => {
					const action = byId.get(id);
					return action ? reason(action.available) : 'unknown';
				},
				edit: (id, payload, then) =>
					this.#edit(id, payload, then, this.#text(byId.get(id)?.label ?? id)),
				run: (action, task) => this.#run(action, task),
				lookup: this.#lookup,
				text: this.#text,
				msg: this.#msg,
				seatName: this.#seatName,
				shown:
					snapshot.panelMode === 'scrubbing' && snapshot.timeline.preview
						? (snapshot.timeline.preview as MatchView<unknown>)
						: view,
				isOpen: (key, fallback) => this.#ui.sections[key] ?? fallback,
				setOpen: (key, open) => {
					this.#ui.sections[key] = open;
					this.#schedule();
				},
				invalidate: () => this.#schedule(),
			};
			this.#syncFollowTurn(ctx);
			let body: TemplateResult;
			const showPanel =
				snapshot.panelMode === 'open' ||
				(snapshot.panelMode === 'scrubbing' && !this.#ui.scrubMini);
			if (showPanel) {
				const side = snapshot.corner.endsWith('left') ? 'left' : 'right';
				this.#syncViewportInset(
					!this.#compact && snapshot.panelLayout.docked,
					side,
					snapshot.panelLayout.width,
				);
				body = this.#panel(ctx);
			} else if (snapshot.panelMode === 'picking') {
				this.#syncViewportInset(false, 'right', 0);
				body = this.#pick(ctx, byId);
			} else if (snapshot.panelMode === 'previewing') {
				this.#syncViewportInset(false, 'right', 0);
				body = this.#previewBar(ctx);
			} else if (snapshot.panelMode === 'scrubbing') {
				this.#syncViewportInset(false, 'right', 0);
				body = this.#scrub(ctx, true);
			} else {
				this.#syncViewportInset(false, 'right', 0);
				body = this.#pill(ctx);
			}
			render(body, this.#dock);
			const focusPath = this.#ui.inspect.focusPath;
			if (focusPath !== null) {
				this.#ui.inspect.focusPath = null;
				const escaped =
					typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
						? CSS.escape(focusPath)
						: focusPath.replace(/["\\]/g, '\\$&');
				const target = this.shadowRoot?.querySelector<HTMLElement>(
					`.tree [data-path="${escaped}"]`,
				);
				const anchor = target?.matches('details')
					? (target.querySelector<HTMLElement>(':scope > summary') ?? target)
					: target;
				anchor?.scrollIntoView?.({ block: 'center' });
			}
		}

		#status({ snapshot, view }: TabContext) {
			if (snapshot.overrides[NETWORK_OVERRIDES.offline] === true)
				return 'offline';
			if (snapshot.panelMode === 'scrubbing') return 'scrubbing';
			if (view && view.status !== 'active') return 'finished';
			return 'live';
		}

		#pill(ctx: TabContext) {
			const { store, snapshot, sandbox } = ctx;
			const count = Object.keys(snapshot.overrides).length;
			const offline = snapshot.overrides[NETWORK_OVERRIDES.offline] === true;
			const sep = html`<span class="sep" aria-hidden="true"></span>`;
			return html`<div
				class="pill surface"
				@pointerdown=${this.#dragStart}
			>
				<button
					type="button"
					class="open brand"
					aria-label=${ctx.msg('pill.open')}
					title=${ctx.msg('pill.openTitle')}
					@click=${() => {
						if (this.#suppressClick) this.#suppressClick = false;
						else store.open();
					}}
				>
					<span class="dot" data-state=${this.#status(ctx)}></span>Bame
				</button>
				${sandbox?.paused ? html`${sep}<span class="badge" title=${ctx.msg('pill.paused')}>${pauseIcon(12)}</span>` : nothing}
				${
					sandbox && sandbox.stepBudget > 0
						? html`${sep}<span class="badge" title=${ctx.msg('pill.stepBudget')}>${ctx.msg('pill.step', { count: sandbox.stepBudget })}</span>`
						: nothing
				}
				${offline ? html`${sep}<span class="badge" title=${ctx.msg('pill.offline')}>${ctx.msg('pill.offlineBadge')}</span>` : nothing}
				${
					count > 0
						? html`${sep}<button
								type="button"
								class="badge overrides"
								title=${count === 1 ? ctx.msg('pill.overrideOne') : ctx.msg('pill.overrides', { count })}
								aria-label=${ctx.msg('pill.resetOverrides', { count })}
								@pointerdown=${(e: PointerEvent) => e.stopPropagation()}
								@click=${(e: MouseEvent) => {
									e.stopPropagation();
									store.resetOverrides();
								}}
							>
								${flagIcon(11)}<span>${count}</span>
							</button>`
						: nothing
				}
			</div>`;
		}

		/** Drag the panel's inner edge (the one facing the page) to resize it. */
		#resizeStart(event: PointerEvent, side: 'left' | 'right', width: number) {
			if (event.button !== 0) return;
			event.preventDefault();
			this.#resize = {
				id: event.pointerId,
				x: event.clientX,
				width,
				// Docked or floating right: the handle is on the left edge.
				sign: side === 'right' ? -1 : 1,
			};
			this.#dock.classList.add('resizing');
			window.addEventListener('pointermove', this.#resizeMove);
			window.addEventListener('pointerup', this.#resizeCommit);
			window.addEventListener('pointercancel', this.#resizeCommit);
		}

		#resizeWidth(event: PointerEvent) {
			const resize = this.#resize;
			if (!resize || resize.id !== event.pointerId) return null;
			const next = resize.width + resize.sign * (event.clientX - resize.x);
			return Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, next));
		}

		#resizeMove = (event: PointerEvent) => {
			const width = this.#resizeWidth(event);
			if (width === null) return;
			// Live feedback without persisting every pixel; committed on release.
			this.shadowRoot
				?.querySelector<HTMLElement>('.panel')
				?.style.setProperty('--bd-width', `${width}px`);
			const snapshot = this.#store?.getSnapshot();
			if (snapshot?.panelMode === 'open' && snapshot.panelLayout.docked) {
				this.#syncViewportInset(
					true,
					snapshot.corner.endsWith('left') ? 'left' : 'right',
					width,
				);
			}
		};

		#resizeCommit = (event: PointerEvent) => {
			const width = this.#resizeWidth(event);
			this.#resizeEnd();
			if (width !== null) this.#store?.setLayout({ width });
		};

		#resizeEnd = () => {
			window.removeEventListener('pointermove', this.#resizeMove);
			window.removeEventListener('pointerup', this.#resizeCommit);
			window.removeEventListener('pointercancel', this.#resizeCommit);
			this.#resize = null;
			this.#dock.classList.remove('resizing');
		};

		#resizeKey(event: KeyboardEvent, side: 'left' | 'right', width: number) {
			if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
			event.preventDefault();
			const outward =
				event.key === (side === 'right' ? 'ArrowLeft' : 'ArrowRight');
			this.#store?.setLayout({ width: width + (outward ? 40 : -40) });
		}

		#dragStart = (event: PointerEvent) => {
			if (event.button !== 0) return;
			this.#drag = {
				id: event.pointerId,
				x: event.clientX,
				y: event.clientY,
				moved: false,
			};
			// Window listeners instead of pointer capture: capture would retarget the click away from the open button.
			window.addEventListener('pointermove', this.#dragMove);
			window.addEventListener('pointerup', this.#dragEnd);
			window.addEventListener('pointercancel', this.#dragCancel);
		};

		#dragMove = (event: PointerEvent) => {
			const drag = this.#drag;
			if (!drag || drag.id !== event.pointerId) return;
			const dx = event.clientX - drag.x;
			const dy = event.clientY - drag.y;
			if (!drag.moved && Math.hypot(dx, dy) < 4) return;
			drag.moved = true;
			this.#dock.classList.add('dragging');
			this.#dock.style.transform = `translate(${dx}px, ${dy}px)`;
		};

		#dragEnd = (event: PointerEvent) => {
			const drag = this.#drag;
			if (!drag || drag.id !== event.pointerId) return;
			this.#dragCancel();
			if (!drag?.moved) return;
			this.#suppressClick = true;
			setTimeout(() => {
				this.#suppressClick = false;
			}, 0);
			this.#store?.setCorner(nearestCorner(event.clientX, event.clientY));
		};

		#dragCancel = () => {
			window.removeEventListener('pointermove', this.#dragMove);
			window.removeEventListener('pointerup', this.#dragEnd);
			window.removeEventListener('pointercancel', this.#dragCancel);
			this.#drag = null;
			this.#dock.classList.remove('dragging');
			this.#dock.style.transform = '';
		};

		#panel(ctx: TabContext) {
			const { store, view, host, snapshot } = ctx;
			const tabs = this.#tabs();
			const scrubbing = snapshot.panelMode === 'scrubbing';
			const enabledTabs = scrubbing
				? tabs.filter((id) => TIMELINE_TABS.has(id))
				: tabs;
			const requested = tabs.includes(snapshot.panelTab)
				? snapshot.panelTab
				: 'players';
			const tab =
				scrubbing && !TIMELINE_TABS.has(requested)
					? (enabledTabs[0] ?? requested)
					: requested;
			const headerView = ctx.shown ?? view;
			const waiting = headerView?.turn?.waitingFor ?? [];
			const turn =
				headerView?.status === 'active' && headerView.turn
					? [
							ctx.msg('context.turn', { number: headerView.turn.number }),
							waiting.length
								? ctx.msg('context.waiting', {
										seats: waiting.map(ctx.seatName).join(', '),
									})
								: ctx.msg('context.current', {
										seat: ctx.seatName(headerView.turn.currentPlayerId),
									}),
						]
					: headerView
						? [ctx.msg('status.finished')]
						: [];
			const totalSteps =
				this.#timeline?.timeline.length ?? snapshot.timeline.length;
			const scrubStep = snapshot.timeline.index ?? totalSteps;
			const context = [
				scrubbing ? ctx.msg('scrub.stepTag', { step: scrubStep }) : null,
				...turn,
			]
				.filter(Boolean)
				.join(' · ');
			const fullTitle = [host.label, context].filter(Boolean).join(' · ');
			const { width } = snapshot.panelLayout;
			const docked = !this.#compact && snapshot.panelLayout.docked;
			const side = snapshot.corner.endsWith('left') ? 'left' : 'right';
			return html`<div
				class=${`panel surface${this.#ui.tall ? ' tall' : ''}${docked ? ' docked' : ''}`}
				data-side=${side}
				style=${`--bd-width: ${width}px`}
				role="dialog"
				aria-modal="false"
				aria-label=${ctx.msg('panel.label')}
			>
				<div
					class="resize"
					?hidden=${this.#compact}
					role="separator"
					aria-orientation="vertical"
					aria-label=${ctx.msg('panel.resize')}
					aria-valuemin=${PANEL_MIN_WIDTH}
					aria-valuemax=${PANEL_MAX_WIDTH}
					aria-valuenow=${width}
					tabindex="0"
					@pointerdown=${(e: PointerEvent) => this.#resizeStart(e, side, width)}
					@keydown=${(e: KeyboardEvent) => this.#resizeKey(e, side, width)}
				></div>
				<div class="header">
					<span class="brand">
						<span class="dot" data-state=${this.#status(ctx)}></span>Bame
					</span>
					<span class="header-meta" title=${fullTitle}>
						${host.label ? html`<span class="mode">${host.label}</span>` : nothing}
						${context ? html`<span class="context">${context}</span>` : nothing}
					</span>
					<span class="controls">
						<button
							type="button"
							class="ghost"
							data-control="dock"
							?hidden=${this.#compact}
							title=${ctx.msg(docked ? 'panel.undock' : 'panel.dock')}
							aria-label=${ctx.msg(docked ? 'panel.undock' : 'panel.dock')}
							aria-pressed=${String(docked)}
							@click=${() => store.setLayout({ docked: !docked })}
						>
							${dockIcon(side, docked)}
						</button>
						<button
							type="button"
							class="ghost"
							?hidden=${docked}
							title=${ctx.msg(this.#ui.tall ? 'panel.shorter' : 'panel.taller')}
							aria-label=${ctx.msg('panel.toggleHeight')}
							aria-pressed=${String(this.#ui.tall)}
							@click=${() => {
								this.#ui.tall = !this.#ui.tall;
								this.render();
							}}
						>
							${heightIcon(this.#ui.tall)}
						</button>
						<button
							type="button"
							class="ghost"
							data-control="minimize"
							title=${ctx.msg('panel.minimizeTitle')}
							aria-label=${ctx.msg('panel.minimize')}
							@click=${() => store.minimize()}
						>
							${minimizeIcon()}
						</button>
					</span>
				</div>
				<div class="tabs" role="tablist" aria-label=${ctx.msg('panel.tabs')}>
					${tabs.map((id) => {
						const disabled = scrubbing && !TIMELINE_TABS.has(id);
						return html`<button
							type="button"
							role="tab"
							id=${`bd-tab-${id}`}
							aria-selected=${String(id === tab)}
							aria-controls="bd-tabpanel"
							tabindex=${id === tab ? '0' : '-1'}
							?disabled=${disabled}
							title=${disabled ? ctx.msg('tab.needsLive') : nothing}
							@click=${() => !disabled && store.setTab(id)}
							@keydown=${(e: KeyboardEvent) =>
								this.#tabKey(e, enabledTabs, tab)}
						>
							${ctx.msg(`tab.${id}`)}
						</button>`;
					})}
				</div>
				<div
					class="content"
					role="tabpanel"
					id="bd-tabpanel"
					aria-labelledby=${`bd-tab-${tab}`}
				>
					${this.#tab(tab, ctx)}
				</div>
				${
					!scrubbing && ctx.sandbox
						? ctx.error
							? feedback(ctx)
							: nothing
						: feedback(ctx)
				}
				${scrubbing ? this.#scrub(ctx, false) : this.#globalControls(ctx)}
			</div>`;
		}

		/**
		 * When the user plays multiple seats (`followTurn`), follow turn changes
		 * between those controlled seats without stealing the view from a bot seat
		 * the user chose to spectate, and wait until active arena presentations
		 * (e.g. dice roll animations) finish before switching.
		 */
		#syncFollowTurn(ctx: TabContext) {
			const { view, sandbox, snapshot } = ctx;
			const acting = currentActingSeats(ctx);
			const key =
				view && view.status === 'active'
					? `${view.id}:${view.turn.number}:${acting.join(',')}`
					: null;
			if (key === this.#lastTurnKey) return;
			// Hold off while an animation or preview is running so React passive
			// effects (setArenaBusy) finish first and animations aren't cut short.
			if (snapshot.busySources.length > 0) return;
			const firstRender = this.#lastTurnKey === null;
			if (firstRender) {
				this.#lastTurnKey = key;
				return;
			}
			if (this.#followTimer !== null) clearTimeout(this.#followTimer);
			this.#followTimer = setTimeout(() => {
				this.#followTimer = null;
				const currentStore = this.#store;
				const currentHost = this.#host;
				if (!currentStore || !currentHost || !this.isConnected) return;
				if (currentStore.getSnapshot().busySources.length > 0) return;
				this.#lastTurnKey = key;
				if (!this.#ui.followTurn || !sandbox || !currentHost.view.setPlayerId)
					return;
				const viewer = currentHost.view.playerId();
				if (viewer === null || !sandbox.controlled.includes(viewer)) return;
				if (acting.includes(viewer)) return;
				const next = acting.find((id) => sandbox.controlled.includes(id));
				if (next) currentHost.view.setPlayerId(next);
			}, 0);
		}

		/** Pause and Step: footer runtime bar, visible across every tab. */
		#globalControls(ctx: TabContext) {
			const { sandbox, view } = ctx;
			if (!sandbox) return nothing;
			const pause = ctx.availability('sandbox:pause');
			const step = ctx.availability('sandbox:step');
			const botCount = view
				? view.players.filter((p) => !sandbox.controlled.includes(p.id)).length
				: 0;
			const noBots = Boolean(view) && botCount === 0 && !sandbox.paused;
			return html`<div class=${`global${sandbox.paused ? ' paused' : ''}`}>
				<button
					type="button"
					class=${sandbox.paused ? 'primary' : ''}
					data-control="pause"
					aria-pressed=${String(sandbox.paused)}
					?disabled=${ctx.pending || pause !== true || noBots}
					title=${
						noBots
							? ctx.msg('bots.noBotsTitle')
							: pause === true
								? ctx.msg('pause.title')
								: reasonText(ctx, pause)
					}
					@click=${() =>
						ctx.edit('sandbox:pause', { paused: !sandbox.paused }, () =>
							ctx.msg(sandbox.paused ? 'pause.resumed' : 'pause.paused'),
						)}
				>
					${sandbox.paused ? playIcon() : pauseIcon()}
					<span>${ctx.msg(sandbox.paused ? 'pause.resume' : 'pause.pause')}</span>
				</button>
				${
					sandbox.paused
						? html`<button
								type="button"
								data-control="step"
								title=${
									sandbox.stepBudget > 0
										? ctx.msg('step.queuedTitle')
										: step === true
											? ctx.msg('step.title')
											: reasonText(ctx, step)
								}
								?disabled=${ctx.pending || step !== true || sandbox.stepBudget > 0}
								@click=${() =>
									ctx.edit('sandbox:step', {}, () => ctx.msg('step.allowed'))}
							>
								${stepIcon()}
								<span>${ctx.msg('step.button')}</span>
								${
									sandbox.stepBudget > 0
										? html`<span class="step-dot" aria-hidden="true"></span>`
										: nothing
								}
							</button>`
						: nothing
				}
				${
					ctx.ui.notice && !ctx.error
						? html`<span class="feedback notice" role="status" title=${ctx.ui.notice}>${ctx.ui.noticeOk ? checkIcon() : nothing}<span>${ctx.ui.notice}</span></span>`
						: html`<span class=${`bot-status${sandbox.paused ? ' paused' : ''}`}>
								${
									sandbox.paused
										? ctx.msg('bots.paused')
										: botCount === 0
											? ctx.msg('bots.none')
											: botCount === 1
												? ctx.msg('bots.activeOne')
												: ctx.msg('bots.activeMany', { count: botCount })
								}
							</span>`
				}
			</div>`;
		}

		#tabKey(event: KeyboardEvent, tabs: DevtoolsTab[], tab: DevtoolsTab) {
			if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
			event.preventDefault();
			const step = event.key === 'ArrowRight' ? 1 : -1;
			const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
			this.#store?.setTab(next);
			queueMicrotask(() =>
				(
					this.shadowRoot?.getElementById(
						`bd-tab-${next}`,
					) as HTMLElement | null
				)?.focus(),
			);
		}

		#tab(tab: DevtoolsTab, ctx: TabContext) {
			switch (tab) {
				case 'edit':
					return editTab(ctx);
				case 'rules':
					return rulesTab(ctx, this.#hasSlot('rules'));
				case 'states':
					return statesTab(ctx);
				case 'history':
					return historyTab(ctx);
				case 'inspect':
					return inspectTab(ctx);
				case 'lab':
					return labTab(ctx, this.#hasSlot('lab'));
				case 'network':
					return networkTab(ctx);
				default:
					return playersTab(ctx);
			}
		}

		#toolBar(
			ctx: TabContext,
			options: {
				className?: string;
				ariaLabel?: string;
				icon: TemplateResult;
				label: string;
				hint?: string;
				doneTitle?: string;
				onDone: () => void;
				error?: EditError | null;
			},
		) {
			return html`<div
				class=${`pick ${options.className ?? ''} surface`.trim()}
				role="status"
				aria-live="polite"
				aria-label=${options.ariaLabel ?? nothing}
			>
				<span class="target" aria-hidden="true">${options.icon}</span>
				<span>${options.label}</span>
				${options.hint ? html`<span class="hint">${options.hint}</span>` : nothing}
				<button
					type="button"
					class="primary"
					title=${options.doneTitle ?? nothing}
					@click=${options.onDone}
				>
					${ctx.msg('pick.done')}
				</button>
				<button
					type="button"
					title=${ctx.msg('pick.cancel')}
					@click=${options.onDone}
				>
					${ctx.msg('pick.esc')}
				</button>
				${
					options.error
						? html`<div class="error" role="status">${crossIcon()}<span>${describeError(ctx, options.error)}</span></div>`
						: nothing
				}
			</div>`;
		}

		#previewBar(ctx: TabContext) {
			const { store, snapshot } = ctx;
			const preview = this.#ui.preview;
			const label =
				preview?.label ?? snapshot.activeTool ?? ctx.msg('preview.label');
			const close = () => this.#stopPreview(store);
			return this.#toolBar(ctx, {
				className: 'preview-bar',
				ariaLabel: ctx.msg('preview.label'),
				icon: playIcon(14),
				label,
				onDone: close,
			});
		}

		#pick(ctx: TabContext, actions: Map<string, SandboxActionDescriptor>) {
			const { store, snapshot } = ctx;
			const id = snapshot.activeTool ?? '';
			const action = actions.get(id);
			return this.#toolBar(ctx, {
				icon: targetIcon(14),
				label: action ? ctx.text(action.label) : id,
				hint: ctx.msg('pick.hint'),
				onDone: () => store.endPick(),
				error: ctx.error,
			});
		}

		#scrub(ctx: TabContext, mini: boolean) {
			const { store, snapshot } = ctx;
			const { index, playing, speedMs } = snapshot.timeline;
			const length =
				this.#timeline?.timeline.length ?? snapshot.timeline.length;
			const at = index ?? length;
			const speed = speedPreset(speedMs);
			const next = nextSpeed(speedMs);
			const go = (step: number) => {
				this.#ui.selected = step;
				store.scrub(step, length);
			};
			const transport = html`
				<button
					type="button"
					class="ghost icon-btn"
					aria-label=${ctx.msg('scrub.previous')}
					title=${ctx.msg('scrub.previous')}
					?disabled=${at <= 0}
					@click=${() => go(at - 1)}
				>
					${stepBackIcon()}
				</button>
				<button
					type="button"
					class="ghost icon-btn"
					aria-label=${ctx.msg(playing ? 'scrub.pause' : 'scrub.play')}
					title=${ctx.msg(playing ? 'scrub.pause' : 'scrub.play')}
					aria-pressed=${String(playing)}
					?disabled=${!playing && length === 0}
					@click=${() => (playing ? store.pause() : play(ctx, length))}
				>
					${playing ? pauseIcon() : playIcon()}
				</button>
				<button
					type="button"
					class="ghost icon-btn"
					aria-label=${ctx.msg('scrub.next')}
					title=${ctx.msg('scrub.next')}
					?disabled=${at >= length}
					@click=${() => go(at + 1)}
				>
					${stepIcon()}
				</button>
				<input
					type="range"
					min="0"
					max=${length}
					.value=${String(at)}
					aria-label=${ctx.msg('scrub.step')}
					@input=${(e: Event) => go(Number((e.currentTarget as HTMLInputElement).value))}
				/>
				<span class="position">${at}/${length}</span>
			`;
			const speedButton = html`<button
				type="button"
				class="scrub-speed"
				data-control="scrub-speed"
				title=${ctx.msg('scrub.speed', { ms: speed.ms })}
				aria-label=${ctx.msg('scrub.speed', { ms: speed.ms })}
				@click=${() => store.setSpeed(next.ms)}
			>
				${speed.label}
			</button>`;
			const forkButton = ctx.host.history
				? confirmButton(
						ctx,
						{
							key: `fork:${at}`,
							label: ctx.msg('scrub.fork'),
							title: ctx.msg('scrub.forkTitle'),
							disabled: at >= length || ctx.pending || !this.#timeline,
						},
						() => fork(ctx, at),
					)
				: nothing;
			const liveButton = html`<button
				type="button"
				class="primary"
				@click=${() => store.returnToLive()}
			>
				${ctx.msg('scrub.live')}
			</button>`;
			if (mini) {
				return html`<div class="scrub surface" role="toolbar" aria-label=${ctx.msg('scrub.label')}>
					${transport}
					${speedButton}
					${forkButton}
					${liveButton}
					<button
						type="button"
						class="ghost icon-btn"
						title=${ctx.msg('scrub.expand')}
						aria-label=${ctx.msg('scrub.expand')}
						@click=${() => {
							this.#ui.scrubMini = false;
							this.render();
						}}
					>
						${panelExpandIcon()}
					</button>
					<button
						type="button"
						class="ghost icon-btn"
						title=${ctx.msg('scrub.close')}
						aria-label=${ctx.msg('scrub.close')}
						@click=${() => store.minimize()}
					>
						${minimizeIcon()}
					</button>
				</div>`;
			}
			return html`<div class="scrub docked-scrub" role="toolbar" aria-label=${ctx.msg('scrub.label')}>
				<div class="scrub-track">${transport}</div>
				<div class="scrub-actions">
					${speedButton}
					<span class="spacer"></span>
					${forkButton}
					${liveButton}
					<button
						type="button"
						class="ghost icon-btn"
						title=${ctx.msg('scrub.mini')}
						aria-label=${ctx.msg('scrub.mini')}
						@click=${() => {
							this.#ui.scrubMini = true;
							this.render();
						}}
					>
						${popoutIcon()}
					</button>
				</div>
			</div>`;
		}

		#syncPlayback(snapshot: DevtoolsSnapshot) {
			const { playing, speedMs } = snapshot.timeline;
			if (!playing || snapshot.panelMode !== 'scrubbing') {
				this.#stopPlayback();
				return;
			}
			if (this.#playback !== null) return;
			this.#playback = setTimeout(() => {
				this.#playback = null;
				const store = this.#store;
				const current = store?.getSnapshot().timeline;
				if (!store || !current?.playing) return;
				const next = (current.index ?? 0) + 1;
				this.#ui.selected = next;
				store.scrub(next, current.length);
			}, speedMs);
		}

		#stopPlayback() {
			if (this.#playback === null) return;
			clearTimeout(this.#playback);
			this.#playback = null;
		}
	};
}
