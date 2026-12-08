import { type MatchView, viewFor } from '@bame/core';
import { isMessageReference, type MessageReference } from '@bame/core/patterns';
import { createTimeline } from '@bame/core/replay';
import {
	isSandboxState,
	listSandboxActions,
	type SandboxActionDescriptor,
	type SandboxSlice,
} from '@bame/sandbox';
import { html, nothing, render, type TemplateResult } from 'lit-html';
import { NETWORK_OVERRIDES } from '../network.js';
import {
	DEVTOOLS_TABS,
	type DevtoolsCorner,
	type DevtoolsSnapshot,
	type DevtoolsStore,
	type DevtoolsTab,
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

import { MESSAGES } from './messages.js';
import { editSubject, editTab } from './tabs/edit.js';
import { fork, historyTab, play } from './tabs/history.js';
import { inspectTab } from './tabs/inspect.js';
import { labTab } from './tabs/lab.js';
import { networkTab } from './tabs/network.js';
import { playersTab } from './tabs/players.js';
import { rulesTab } from './tabs/rules.js';
import { describeError, feedback } from './tabs/shared.js';
import { statesTab } from './tabs/states.js';

export const DEFAULT_TAG_NAME = 'bame-devtools';

const TAB_LABELS: Record<DevtoolsTab, string> = {
	players: 'Players',
	edit: 'Edit',
	rules: 'Rules',
	states: 'States',
	history: 'History',
	inspect: 'Inspect',
	lab: 'UI Lab',
	network: 'Network',
};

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
			inspect: { open: new Set(['state']), query: '' },
			tall: false,
			selected: null,
			notice: null,
		};
		#timeline: LoadedTimeline | null = null;
		#loadingTimeline: string | null = null;
		#previewKey: string | null = null;
		#lastTab: DevtoolsTab | null = null;
		#drag: { id: number; x: number; y: number; moved: boolean } | null = null;
		#suppressClick = false;
		#playback: ReturnType<typeof setTimeout> | null = null;
		#observer: MutationObserver | null = null;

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
			this.#host = host;
			this.#error = null;
			this.#timeline = null;
			this.#ui.drafts = {};
			this.#ui.touched = {};
			this.#ui.selected = null;
			this.#ui.notice = null;
			this.#rewire();
		}

		connectedCallback() {
			if (!document.getElementById(SLOTTED_STYLE_ID)) {
				const slotted = document.createElement('style');
				slotted.id = SLOTTED_STYLE_ID;
				slotted.textContent = SLOTTED_STYLES;
				document.head.append(slotted);
			}
			window.addEventListener('keydown', this.#onKey);
			this.#observer = new MutationObserver(() => this.#schedule());
			// Slot-backed tabs appear when the host adds slotted children.
			this.#observer.observe(this, { childList: true });
			this.#rewire();
		}

		disconnectedCallback() {
			window.removeEventListener('keydown', this.#onKey);
			this.#dragCancel();
			this.#observer?.disconnect();
			this.#observer = null;
			this.#stopPlayback();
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

		#t = (label: string | MessageReference): string => {
			try {
				const out = this.#host?.translate?.(label);
				if (out) return out;
			} catch {
				// Fall back to the key below.
			}
			return isMessageReference(label) ? label.key : label;
		};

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
				lab: this.#hasSlot('lab'),
				network: Boolean(host.network),
			};
			return DEVTOOLS_TABS.filter((tab) => has[tab]);
		}

		#run(action: string, task: () => Promise<unknown>) {
			if (this.#pending) return;
			this.#pending = true;
			this.#error = null;
			this.#ui.notice = null;
			this.#schedule();
			void task()
				.catch((error: unknown) => {
					this.#error = errorOf(action, error);
				})
				.finally(() => {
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
					this.#ui.notice =
						typeof text === 'string' ? text : MESSAGES.done(label);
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
				this.#ui.notice = null;
			}
			this.#syncTimeline(snapshot, this.#view());
			this.#syncPreview(snapshot);
			this.#syncPlayback(store.getSnapshot());
		}

		/** Load (or refresh) the timeline when the match changed and it is needed. */
		#syncTimeline(snapshot: DevtoolsSnapshot, view: MatchView<unknown> | null) {
			const history = this.#host?.history;
			const needed =
				snapshot.panelMode === 'scrubbing' ||
				(snapshot.panelMode === 'open' &&
					(snapshot.panelTab === 'history' || snapshot.panelTab === 'inspect'));
			if (!history || !view || !needed) return;
			const key = `${view.id}:${view.version}`;
			if (this.#timeline?.key === key || this.#loadingTimeline === key) return;
			this.#loadingTimeline = key;
			history
				.getMatch()
				.then((match) => {
					if (this.#loadingTimeline !== key) return;
					this.#timeline = match
						? { key, match, timeline: createTimeline(history.game, match) }
						: null;
				})
				.catch((error: unknown) => {
					this.#error = errorOf('timeline', error);
				})
				.finally(() => {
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

		render() {
			const store = this.#store;
			const host = this.#host;
			if (!store || !host || !this.isConnected) {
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
					this.#edit(id, payload, then, this.#t(byId.get(id)?.label ?? id)),
				run: (action, task) => this.#run(action, task),
				t: this.#t,
				seatName: (id) => host.view.seat?.(id)?.name ?? id,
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
			let body: TemplateResult;
			switch (snapshot.panelMode) {
				case 'open':
					body = this.#panel(ctx);
					break;
				case 'picking':
					body = this.#pick(ctx, byId);
					break;
				case 'scrubbing':
					body = this.#scrub(ctx);
					break;
				default:
					body = this.#pill(ctx);
			}
			render(body, this.#dock);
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
			const sep = html`<span class="sep" aria-hidden="true">·</span>`;
			return html`<div
				class="pill surface"
				@pointerdown=${this.#dragStart}
			>
				<button
					type="button"
					class="open"
					aria-label="Open Bame devtools (Shift+D)"
					title="Open devtools (Shift+D) — drag to move"
					@click=${() => {
						if (this.#suppressClick) this.#suppressClick = false;
						else store.open();
					}}
				>
					<span class="dot" data-state=${this.#status(ctx)}></span>Bame
				</button>
				${sandbox?.paused ? html`${sep}<span class="badge" title="Bots paused">⏸</span>` : nothing}
				${
					sandbox && sandbox.stepBudget > 0
						? html`${sep}<span class="badge" title="Step budget">step ${sandbox.stepBudget}</span>`
						: nothing
				}
				${offline ? html`${sep}<span class="badge" title="Simulated offline">offline</span>` : nothing}
				${
					count > 0
						? html`${sep}<button
								type="button"
								class="badge overrides ghost"
								title=${`${count} active override${count === 1 ? '' : 's'} — click to reset`}
								aria-label=${`Reset ${count} devtools overrides`}
								@pointerdown=${(e: PointerEvent) => e.stopPropagation()}
								@click=${(e: MouseEvent) => {
									e.stopPropagation();
									store.resetOverrides();
								}}
							>
								${count} ⚑
							</button>`
						: nothing
				}
			</div>`;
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
			const tab = tabs.includes(snapshot.panelTab)
				? snapshot.panelTab
				: 'players';
			const waiting = view?.turn.waitingFor ?? [];
			const turn =
				view?.status === 'active'
					? [
							`turn ${view.turn.number}`,
							waiting.length
								? `waiting ${waiting.map(ctx.seatName).join(', ')}`
								: `▶ ${ctx.seatName(view.turn.currentPlayerId)}`,
						]
					: view
						? [view.status]
						: [];
			const context = [host.label, ...turn].filter(Boolean).join(' · ');
			return html`<div
				class=${`panel surface${this.#ui.tall ? ' tall' : ''}`}
				role="dialog"
				aria-modal="false"
				aria-label="Bame devtools"
			>
				<div class="header">
					<span class="dot" data-state=${this.#status(ctx)}></span>
					<span class="title">Bame</span>
					<span class="context" title=${context}>${context}</span>
					<span class="controls">
						<button
							type="button"
							class="ghost"
							title=${this.#ui.tall ? 'Shorter panel' : 'Taller panel'}
							aria-label="Toggle panel height"
							aria-pressed=${String(this.#ui.tall)}
							@click=${() => {
								this.#ui.tall = !this.#ui.tall;
								this.render();
							}}
						>
							⤢
						</button>
						<button
							type="button"
							class="ghost"
							title="Minimize (Shift+D)"
							aria-label="Minimize devtools"
							@click=${() => store.minimize()}
						>
							_
						</button>
					</span>
				</div>
				${this.#globalControls(ctx)}
				<div class="tabs" role="tablist" aria-label="Devtools tabs">
					${tabs.map(
						(id) =>
							html`<button
								type="button"
								role="tab"
								id=${`bd-tab-${id}`}
								aria-selected=${String(id === tab)}
								aria-controls="bd-tabpanel"
								tabindex=${id === tab ? '0' : '-1'}
								@click=${() => store.setTab(id)}
								@keydown=${(e: KeyboardEvent) => this.#tabKey(e, tabs, tab)}
							>
								${TAB_LABELS[id]}
							</button>`,
					)}
				</div>
				<div
					class="content"
					role="tabpanel"
					id="bd-tabpanel"
					aria-labelledby=${`bd-tab-${tab}`}
				>
					${this.#tab(tab, ctx)}
				</div>
				${feedback(ctx)}
			</div>`;
		}

		/** Pause and Step: used from every tab, so they live in the header. */
		#globalControls(ctx: TabContext) {
			const { sandbox } = ctx;
			if (!sandbox) return nothing;
			const pause = ctx.availability('sandbox:pause');
			const step = ctx.availability('sandbox:step');
			return html`<div class="global row">
				<button
					type="button"
					class=${sandbox.paused ? 'primary' : ''}
					data-control="pause"
					aria-pressed=${String(sandbox.paused)}
					?disabled=${ctx.pending || pause !== true}
					title=${pause === true ? 'Pause every seat a bot plays' : pause}
					@click=${() =>
						ctx.edit('sandbox:pause', { paused: !sandbox.paused }, () =>
							sandbox.paused ? 'Bots resumed' : 'Bots paused',
						)}
				>
					${sandbox.paused ? '▶ Resume bots' : '⏸ Pause bots'}
				</button>
				<button
					type="button"
					data-control="step"
					title=${
						!sandbox.paused
							? 'Pause the bots first'
							: step === true
								? 'Let one paused seat make a single move'
								: step
					}
					?disabled=${ctx.pending || !sandbox.paused || step !== true}
					@click=${() => ctx.edit('sandbox:step', {}, () => 'One move allowed')}
				>
					Step 1
				</button>
				<span class="spacer"></span>
				<span class="muted">${MESSAGES.stepBudget(sandbox.stepBudget)}</span>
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
					return labTab();
				case 'network':
					return networkTab(ctx);
				default:
					return playersTab(ctx);
			}
		}

		#pick(ctx: TabContext, actions: Map<string, SandboxActionDescriptor>) {
			const { store, snapshot } = ctx;
			const id = snapshot.activeTool ?? '';
			const action = actions.get(id);
			return html`<div class="pick surface" role="status" aria-live="polite">
				<span class="target" aria-hidden="true">⌖</span>
				<span>${action ? ctx.t(action.label) : id}</span>
				<span class="hint">— click the board</span>
				<button type="button" class="primary" @click=${() => store.endPick()}>
					Done
				</button>
				<button type="button" title="Cancel (Esc)" @click=${() => store.endPick()}>
					Esc
				</button>
				${
					ctx.error
						? html`<div class="error" role="status">✗ ${describeError(ctx, ctx.error)}</div>`
						: nothing
				}
			</div>`;
		}

		#scrub(ctx: TabContext) {
			const { store, snapshot } = ctx;
			const { index, playing } = snapshot.timeline;
			const length =
				this.#timeline?.timeline.length ?? snapshot.timeline.length;
			const at = index ?? length;
			const go = (step: number) => {
				this.#ui.selected = step;
				store.scrub(step, length);
			};
			return html`<div class="scrub surface" role="toolbar" aria-label="Timeline scrubber">
				<button type="button" class="ghost" aria-label="Previous step" ?disabled=${at <= 0} @click=${() => go(at - 1)}>
					◀
				</button>
				<button type="button" class="ghost" aria-label="Next step" ?disabled=${at >= length} @click=${() => go(at + 1)}>
					▶
				</button>
				<button
					type="button"
					class="ghost"
					aria-label=${playing ? 'Pause playback' : 'Play'}
					aria-pressed=${String(playing)}
					?disabled=${!playing && at >= length}
					@click=${() => (playing ? store.pause() : play(ctx, length))}
				>
					${playing ? '⏸' : '⏵'}
				</button>
				<input
					type="range"
					min="0"
					max=${length}
					.value=${String(at)}
					aria-label="Timeline step"
					@input=${(e: Event) => go(Number((e.currentTarget as HTMLInputElement).value))}
				/>
				<span class="position">${at}/${length}</span>
				${
					ctx.host.history
						? html`<button
								type="button"
								title="Replace the match with its history up to this step"
								?disabled=${at >= length || ctx.pending || !this.#timeline}
								@click=${() => fork(ctx, at)}
							>
								Fork
							</button>`
						: nothing
				}
				<button type="button" @click=${() => store.returnToLive()}>Live</button>
				<button type="button" class="ghost" aria-label="Close timeline" @click=${() => store.minimize()}>
					✕
				</button>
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
