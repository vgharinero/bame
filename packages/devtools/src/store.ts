export type DevtoolsPanelMode = 'minimized' | 'open' | 'picking' | 'scrubbing';
export type DevtoolsCorner =
	| 'bottom-left'
	| 'bottom-right'
	| 'top-left'
	| 'top-right';

export interface DevtoolsSnapshot {
	panelMode: DevtoolsPanelMode;
	/** Persisted through the injected `storage`. */
	corner: DevtoolsCorner;
	/** Sandbox action id being picked on the board. */
	activeTool: string | null;
	/** Plain key/value overrides (e.g. `'network.latencyMs'`, `'presence.p2'`). */
	overrides: Readonly<Record<string, unknown>>;
	/** `index: null` means live (not scrubbing). */
	timeline: { index: number | null; length: number };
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
	pick(actionId: string): void;
	endPick(): void;
	scrub(index: number, length: number): void;
	returnToLive(): void;
	/** Multi-source busy flag: arena animations and devtools never clobber each other. */
	setBusy(source: string, busy: boolean): void;
	setOverride(key: string, value: unknown): void;
	clearOverride(key: string): void;
	resetOverrides(): void;
}

export interface CreateDevtoolsStoreOptions {
	/** e.g. `localStorage`; only used to persist the panel corner. */
	storage?: Pick<Storage, 'getItem' | 'setItem'>;
	key?: string;
}

const CORNERS: readonly DevtoolsCorner[] = [
	'bottom-left',
	'bottom-right',
	'top-left',
	'top-right',
];
const DEFAULT_KEY = 'bame.devtools';

function readCorner(
	storage: CreateDevtoolsStoreOptions['storage'],
	key: string,
): DevtoolsCorner | undefined {
	try {
		const raw = storage?.getItem(key);
		if (!raw) return undefined;
		const parsed = JSON.parse(raw) as { corner?: unknown };
		return CORNERS.includes(parsed.corner as DevtoolsCorner)
			? (parsed.corner as DevtoolsCorner)
			: undefined;
	} catch {
		return undefined;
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

	let panelMode: DevtoolsPanelMode = 'minimized';
	let corner: DevtoolsCorner = readCorner(storage, key) ?? 'bottom-right';
	let activeTool: string | null = null;
	let overrides: Record<string, unknown> = {};
	let timeline: DevtoolsSnapshot['timeline'] = { index: null, length: 0 };
	const busySources = new Set<string>();

	const build = (): DevtoolsSnapshot => {
		const sources = [...busySources].sort();
		return Object.freeze({
			panelMode,
			corner,
			activeTool,
			overrides,
			timeline,
			busy:
				panelMode === 'picking' ||
				panelMode === 'scrubbing' ||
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
			storage?.setItem(key, JSON.stringify({ corner }));
		} catch {
			// Storage may be full or unavailable (private mode); the corner is cosmetic.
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
			if (timeline.index !== null) timeline = { ...timeline, index: null };
			commit();
		},
		minimize() {
			if (panelMode === 'minimized') return;
			panelMode = 'minimized';
			activeTool = null;
			if (timeline.index !== null) timeline = { ...timeline, index: null };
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
			timeline = { index: clamped, length: total };
			commit();
		},
		returnToLive() {
			if (panelMode !== 'scrubbing' && timeline.index === null) return;
			if (panelMode === 'scrubbing') panelMode = 'open';
			timeline = { ...timeline, index: null };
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
