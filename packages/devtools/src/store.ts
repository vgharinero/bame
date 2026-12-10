export type DevtoolsPanelMode =
	| 'minimized'
	| 'open'
	| 'picking'
	| 'scrubbing'
	| 'previewing';
export type DevtoolsCorner =
	| 'bottom-left'
	| 'bottom-right'
	| 'top-left'
	| 'top-right';

export type DevtoolsTab =
	| 'players'
	| 'edit'
	| 'rules'
	| 'states'
	| 'history'
	| 'inspect'
	| 'lab'
	| 'network';

/** How the open panel sits on the page. Persisted. */
export interface DevtoolsPanelLayout {
	/** Docked to the side of the viewport (full height) instead of floating in a corner. */
	docked: boolean;
	/** Panel width in CSS pixels (clamped to the viewport when rendered). */
	width: number;
}

export interface DevtoolsTimelineState {
	/** `null` means live (not scrubbing). */
	index: number | null;
	length: number;
	/** Auto-playback is running (the UI advances `index` every `speedMs`). */
	playing: boolean;
	/** Auto-playback step interval. Persisted. */
	speedMs: number;
	/**
	 * The match view at `index` while scrubbing, for the game to render
	 * instead of the live one. `null` when live or not computed yet.
	 */
	preview: unknown;
}

export interface DevtoolsSnapshot {
	panelMode: DevtoolsPanelMode;
	/** Persisted through the injected `storage`. */
	corner: DevtoolsCorner;
	/** Selected panel tab. Persisted. */
	panelTab: DevtoolsTab;
	/** Floating or docked, and the panel width. Persisted. */
	panelLayout: DevtoolsPanelLayout;
	/** Sandbox action id being picked on the board. */
	activeTool: string | null;
	/** Plain key/value overrides (e.g. `'network.latencyMs'`, `'presence.p2'`). */
	overrides: Readonly<Record<string, unknown>>;
	timeline: DevtoolsTimelineState;
	/** `picking || scrubbing || any busy source`; feed it to bot controllers. */
	busy: boolean;
	busySources: readonly string[];
}

export interface DevtoolsStore {
	getSnapshot(): DevtoolsSnapshot;
	subscribe(listener: (snapshot: DevtoolsSnapshot) => void): () => void;
	destroy(): void;
	open(): void;
	minimize(): void;
	setCorner(corner: DevtoolsCorner): void;
	setTab(tab: DevtoolsTab): void;
	/** Dock or float the panel and/or set its width (clamped to 320–1200 px). */
	setLayout(layout: Partial<DevtoolsPanelLayout>): void;
	pick(actionId: string): void;
	endPick(): void;
	/** Collapse the panel to the compact preview bar while viewing a board effect or Lab preview. */
	collapsePreview(toolId: string): void;
	/** Return from the compact preview bar back to the open panel. */
	endPreview(): void;
	scrub(index: number, length: number): void;
	returnToLive(): void;
	/** Start auto-playback (only while scrubbing; scrub first). */
	play(): void;
	pause(): void;
	setSpeed(ms: number): void;
	/** Set the scrubbed view (ignored unless scrubbing). */
	setPreview(view: unknown): void;
	/** Multi-source busy flag: arena animations and devtools never clobber each other. */
	setBusy(source: string, busy: boolean): void;
	setOverride(key: string, value: unknown): void;
	clearOverride(key: string): void;
	resetOverrides(): void;
}

export interface CreateDevtoolsStoreOptions {
	/** e.g. `localStorage`; persists the panel corner, tab, layout and playback speed. */
	storage?: Pick<Storage, 'getItem' | 'setItem'>;
	key?: string;
	/** Corner used until the user drags the pill elsewhere (default `'bottom-right'`). */
	defaultCorner?: DevtoolsCorner;
}

const CORNERS: readonly DevtoolsCorner[] = [
	'bottom-left',
	'bottom-right',
	'top-left',
	'top-right',
];
/** Tabs in display order (by how often a developer needs them). */
export const DEVTOOLS_TABS: readonly DevtoolsTab[] = [
	'players',
	'edit',
	'rules',
	'states',
	'history',
	'inspect',
	'lab',
	'network',
];
const DEFAULT_KEY = 'bame.devtools';
const DEFAULT_SPEED_MS = 500;
export const PANEL_MIN_WIDTH = 320;
export const PANEL_MAX_WIDTH = 1200;
const DEFAULT_LAYOUT: DevtoolsPanelLayout = { docked: false, width: 480 };
const MIN_SPEED_MS = 16;
const MAX_SPEED_MS = 10_000;

interface Persisted {
	corner?: DevtoolsCorner;
	panelTab?: DevtoolsTab;
	speedMs?: number;
	panelLayout?: Partial<DevtoolsPanelLayout>;
}

const clampWidth = (px: number) =>
	Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, Math.round(px)));

const clampSpeed = (ms: number) =>
	Math.max(MIN_SPEED_MS, Math.min(MAX_SPEED_MS, Math.round(ms)));

function readLayout(raw: object): Partial<DevtoolsPanelLayout> {
	const { docked, width } = raw as Record<string, unknown>;
	return {
		...(typeof docked === 'boolean' ? { docked } : {}),
		...(typeof width === 'number' && Number.isFinite(width)
			? { width: clampWidth(width) }
			: {}),
	};
}

function readPersisted(
	storage: CreateDevtoolsStoreOptions['storage'],
	key: string,
): Persisted {
	try {
		const raw = storage?.getItem(key);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		return {
			...(CORNERS.includes(parsed.corner as DevtoolsCorner)
				? { corner: parsed.corner as DevtoolsCorner }
				: {}),
			...(DEVTOOLS_TABS.includes(parsed.panelTab as DevtoolsTab)
				? { panelTab: parsed.panelTab as DevtoolsTab }
				: {}),
			...(typeof parsed.speedMs === 'number' && Number.isFinite(parsed.speedMs)
				? { speedMs: clampSpeed(parsed.speedMs) }
				: {}),
			...(typeof parsed.panelLayout === 'object' && parsed.panelLayout !== null
				? { panelLayout: readLayout(parsed.panelLayout) }
				: {}),
		};
	} catch {
		return {};
	}
}

/**
 * Framework-free UI state for devtools. Structurally compatible with other
 * bame stores (`getSnapshot` + `subscribe`), so React's `useSyncExternalStore`
 * or Vue refs can consume it directly. Snapshots are immutable and only
 * replaced when something changes.
 */
export function createDevtoolsStore(
	options: CreateDevtoolsStoreOptions = {},
): DevtoolsStore {
	const { storage } = options;
	const key = options.key ?? DEFAULT_KEY;
	const listeners = new Set<(snapshot: DevtoolsSnapshot) => void>();
	let destroyed = false;

	const persisted = readPersisted(storage, key);
	let panelMode: DevtoolsPanelMode = 'minimized';
	let corner: DevtoolsCorner =
		persisted.corner ?? options.defaultCorner ?? 'bottom-right';
	let panelTab: DevtoolsTab = persisted.panelTab ?? 'players';
	let panelLayout: DevtoolsPanelLayout = Object.freeze({
		...DEFAULT_LAYOUT,
		...persisted.panelLayout,
	});
	let activeTool: string | null = null;
	let overrides: Record<string, unknown> = {};
	let timeline: DevtoolsTimelineState = {
		index: null,
		length: 0,
		playing: false,
		speedMs: persisted.speedMs ?? DEFAULT_SPEED_MS,
		preview: null,
	};
	/** Leaving scrub mode always stops playback. */
	const live = () => {
		if (
			timeline.index !== null ||
			timeline.playing ||
			timeline.preview !== null
		)
			timeline = { ...timeline, index: null, playing: false, preview: null };
	};
	const busySources = new Set<string>();

	const build = (): DevtoolsSnapshot => {
		const sources = [...busySources].sort();
		return Object.freeze({
			panelMode,
			corner,
			panelTab,
			panelLayout,
			activeTool,
			overrides,
			timeline,
			busy:
				panelMode === 'picking' ||
				panelMode === 'scrubbing' ||
				panelMode === 'previewing' ||
				sources.length > 0,
			busySources: Object.freeze(sources),
		});
	};
	let snapshot = build();

	const commit = () => {
		if (destroyed) return;
		snapshot = build();
		for (const listener of [...listeners]) listener(snapshot);
	};

	const persist = () => {
		try {
			storage?.setItem(
				key,
				JSON.stringify({
					corner,
					panelTab,
					panelLayout,
					speedMs: timeline.speedMs,
				}),
			);
		} catch {
			// Storage may be full or unavailable (private mode); these are cosmetic.
		}
	};

	const clearOverride = (name: string) => {
		if (!Object.hasOwn(overrides, name)) return;
		const { [name]: _removed, ...rest } = overrides;
		overrides = Object.freeze(rest);
		commit();
	};

	return {
		getSnapshot: () => snapshot,
		subscribe(listener) {
			if (destroyed) return () => {};
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		destroy() {
			destroyed = true;
			listeners.clear();
		},
		open() {
			if (panelMode === 'open' && activeTool === null) return;
			panelMode = 'open';
			activeTool = null;
			live();
			commit();
		},
		minimize() {
			if (panelMode === 'minimized') return;
			panelMode = 'minimized';
			activeTool = null;
			live();
			commit();
		},
		setCorner(next) {
			if (!CORNERS.includes(next))
				throw new Error(`Unknown devtools corner: ${String(next)}`);
			if (next === corner) return;
			corner = next;
			persist();
			commit();
		},
		setTab(tab) {
			if (!DEVTOOLS_TABS.includes(tab))
				throw new Error(`Unknown devtools tab: ${String(tab)}`);
			if (tab === panelTab) return;
			panelTab = tab;
			persist();
			commit();
		},
		setLayout(layout) {
			const docked = layout.docked ?? panelLayout.docked;
			let width = panelLayout.width;
			if (layout.width !== undefined) {
				if (!Number.isFinite(layout.width))
					throw new Error(`Invalid panel width: ${String(layout.width)}`);
				width = clampWidth(layout.width);
			}
			if (docked === panelLayout.docked && width === panelLayout.width) return;
			panelLayout = Object.freeze({ docked, width });
			persist();
			commit();
		},
		pick(actionId) {
			if (panelMode === 'picking' && activeTool === actionId) return;
			panelMode = 'picking';
			activeTool = actionId;
			commit();
		},
		endPick() {
			if (panelMode !== 'picking') return;
			panelMode = 'open';
			activeTool = null;
			commit();
		},
		collapsePreview(toolId) {
			if (panelMode === 'previewing' && activeTool === toolId) return;
			panelMode = 'previewing';
			activeTool = toolId;
			commit();
		},
		endPreview() {
			if (panelMode !== 'previewing') return;
			panelMode = 'open';
			activeTool = null;
			commit();
		},
		scrub(index, length) {
			const total = Math.max(0, Math.trunc(length));
			const clamped = Math.max(0, Math.min(Math.trunc(index), total));
			if (
				panelMode === 'scrubbing' &&
				timeline.index === clamped &&
				timeline.length === total
			)
				return;
			panelMode = 'scrubbing';
			activeTool = null;
			timeline = {
				...timeline,
				index: clamped,
				length: total,
				// Playback stops by itself at the live end.
				playing: timeline.playing && clamped < total,
			};
			commit();
		},
		returnToLive() {
			if (panelMode !== 'scrubbing' && timeline.index === null) return;
			if (panelMode === 'scrubbing') panelMode = 'open';
			live();
			commit();
		},
		play() {
			if (panelMode !== 'scrubbing' || timeline.playing) return;
			timeline = { ...timeline, playing: true };
			commit();
		},
		pause() {
			if (!timeline.playing) return;
			timeline = { ...timeline, playing: false };
			commit();
		},
		setPreview(view) {
			if (panelMode !== 'scrubbing' || Object.is(timeline.preview, view))
				return;
			timeline = { ...timeline, preview: view ?? null };
			commit();
		},
		setSpeed(ms) {
			if (!Number.isFinite(ms))
				throw new Error(`Invalid playback speed: ${String(ms)}`);
			const next = clampSpeed(ms);
			if (next === timeline.speedMs) return;
			timeline = { ...timeline, speedMs: next };
			persist();
			commit();
		},
		setBusy(source, busy) {
			if (busy === busySources.has(source)) return;
			if (busy) busySources.add(source);
			else busySources.delete(source);
			commit();
		},
		setOverride(name, value) {
			if (value === undefined) return clearOverride(name);
			if (Object.is(overrides[name], value)) return;
			overrides = Object.freeze({ ...overrides, [name]: value });
			commit();
		},
		clearOverride,
		resetOverrides() {
			if (Object.keys(overrides).length === 0) return;
			overrides = Object.freeze({});
			commit();
		},
	};
}
