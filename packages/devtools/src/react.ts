import type { MatchView } from '@bame/core';
import {
	createElement,
	Fragment,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
// Types only: the element is loaded lazily through `options.load`.
import type * as ElementModule from './element/index.js';
import type {
	DevPick,
	DevtoolsHost,
	DevtoolsSeat,
	MountedDevtools,
} from './element/index.js';
import type { DevtoolsSnapshot, DevtoolsStore } from './store.js';

export interface UseDevtoolsOptions {
	store: DevtoolsStore;
	/** `() => import('@bame/devtools/element')`, kept in app code so bundlers can drop it. */
	load: () => Promise<typeof ElementModule>;
	label?: string;
	view: MatchView<unknown> | null;
	/** Rendered seat and its setter (the "View" column). */
	viewer: readonly [string | null, ((id: string) => void)?];
	seats?: Readonly<Record<string, DevtoolsSeat>>;
	/** Capabilities, as in `DevtoolsHost` (`runtimeHistory` builds `history` for a local runtime). */
	sandbox?: DevtoolsHost['sandbox'];
	history?: DevtoolsHost['history'];
	/** The runtime is wrapped with `withNetworkSimulation(runtime, store)`. */
	network?: boolean;
	scenarios?: DevtoolsHost['scenarios'];
	/** Declarative UI Lab previews rendered inside the Lab tab. */
	lab?: DevtoolsHost['lab'];
	translate?: DevtoolsHost['translate'];
	/** Panel language; re-renders the panel when it changes. */
	locale?: string;
	/** Extra languages or overrides for the bundled catalogs (see `DevtoolsHost.messages`). */
	messages?: DevtoolsHost['messages'];
	/** Game UI rendered inside the Rules / UI Lab tabs (keeps the game's CSS). */
	slots?: { rules?: ReactNode; lab?: ReactNode };
}

export interface DevtoolsBinding {
	/** Picking, scrubbing or any busy source: keep bots and timers quiet. */
	busy: boolean;
	/** Board picking in progress, or `null`. */
	pick: DevPick | null;
	/** Scrubbed timeline view to render instead of the live one, or `null`. */
	preview: MatchView<unknown> | null;
	/**
	 * Bumped whenever devtools replaces the match (fork, import, scenario).
	 * Put it in the board's `key` so animation state does not outlive the history it came from.
	 */
	revision: number;
	/** Report arena animations (merged into `busy`). Stable. */
	setArenaBusy(busy: boolean): void;
	/** Slot portals; render it anywhere in the tree (`null` when off). */
	mount: ReactNode;
}

const ARENA_BUSY = 'arena';
const SLOTS = ['rules', 'lab'] as const;
const modules = new WeakMap<object, typeof ElementModule>();
const noopSubscribe = () => () => {};
const noop = () => {};

/** Host that always reads the latest options, so one host serves a whole match. */
function createHost(
	current: () => UseDevtoolsOptions,
	listeners: Set<() => void>,
	onLoad: () => void,
): DevtoolsHost {
	const options = current();
	const { history, sandbox } = options;
	return {
		label: options.label,
		view: {
			get: () => current().view,
			subscribe(listener) {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			playerId: () => current().viewer[0],
			setPlayerId: options.viewer[1] && ((id) => current().viewer[1]?.(id)),
			seat: (id) => current().seats?.[id],
		},
		...(sandbox
			? {
					sandbox: {
						game: sandbox.game,
						edit: (id, payload) =>
							(current().sandbox ?? sandbox).edit(id, payload),
					},
				}
			: {}),
		...(history
			? {
					history: {
						game: history.game,
						getMatch: () => (current().history ?? history).getMatch(),
						async loadMatch(match) {
							await (current().history ?? history).loadMatch(match);
							onLoad();
						},
					},
				}
			: {}),
		...(options.network ? { network: true as const } : {}),
		...(options.scenarios
			? { scenarios: (players) => current().scenarios?.(players) ?? [] }
			: {}),
		...(options.lab ? { lab: options.lab } : {}),
		get lab() {
			return current().lab;
		},
		translate: (text, params) => current().translate?.(text, params),
		get locale() {
			return current().locale;
		},
		get messages() {
			return current().messages;
		},
	};
}

/**
 * Mount `<bame-devtools>` for a match and bind its state to React. Pass
 * `false` to disable (nothing is loaded); the element loads lazily.
 */
export function useDevtools(
	options: UseDevtoolsOptions | false | null | undefined,
): DevtoolsBinding {
	const enabled = options ? options : null;
	const store = enabled?.store ?? null;
	const load = enabled?.load ?? null;
	const [mod, setMod] = useState(() =>
		load ? (modules.get(load) ?? null) : null,
	);
	useEffect(() => {
		if (!load || mod) return;
		let live = true;
		void load().then((loaded) => {
			modules.set(load, loaded);
			if (live) setMod(loaded);
		});
		return () => {
			live = false;
		};
	}, [load, mod]);

	const snapshot = useSyncExternalStore<DevtoolsSnapshot | null>(
		store ? store.subscribe : noopSubscribe,
		() => store?.getSnapshot() ?? null,
		() => store?.getSnapshot() ?? null,
	);

	const latest = useRef(enabled);
	latest.current = enabled;
	const listeners = useMemo(() => new Set<() => void>(), []);
	const [revision, setRevision] = useState(0);
	// One host per game and capability set; it reads everything else through `latest`.
	// biome-ignore lint/correctness/useExhaustiveDependencies: deps are the host's shape
	const host = useMemo(
		() =>
			enabled
				? createHost(
						() => latest.current as UseDevtoolsOptions,
						listeners,
						() => setRevision((value) => value + 1),
					)
				: null,
		[
			Boolean(enabled),
			enabled?.sandbox?.game,
			enabled?.history?.game,
			Boolean(enabled?.network),
			Boolean(enabled?.scenarios),
			enabled?.label,
			listeners,
		],
	);

	const [mounted, setMounted] = useState<MountedDevtools | null>(null);
	const hostRef = useRef(host);
	hostRef.current = host;
	useEffect(() => {
		if (!mod || !store || !hostRef.current) return;
		const next = mod.mountDevtools({ store, host: hostRef.current });
		setMounted(next);
		return () => {
			next.destroy();
			setMounted(null);
		};
	}, [mod, store]);
	useEffect(() => {
		if (mounted && host) mounted.setHost(host);
	}, [mounted, host]);

	const view = enabled?.view ?? null;
	const viewer = enabled?.viewer[0] ?? null;
	const locale = enabled?.locale;
	const messages = enabled?.messages;
	const lab = enabled?.lab;
	// biome-ignore lint/correctness/useExhaustiveDependencies: notify on view/viewer/language/lab changes
	useEffect(() => {
		for (const listener of [...listeners]) listener();
	}, [view, viewer, locale, messages, lab, listeners]);

	useEffect(() => () => store?.setBusy(ARENA_BUSY, false), [store]);
	const setArenaBusy = useCallback(
		(busy: boolean) => store?.setBusy(ARENA_BUSY, busy),
		[store],
	);

	const containers = useMemo(
		() =>
			typeof document === 'undefined'
				? null
				: Object.fromEntries(
						SLOTS.map((name) => {
							const div = document.createElement('div');
							div.slot = name;
							return [name, div];
						}),
					),
		[],
	);
	const slots = enabled?.slots;
	const hasRules = Boolean(slots?.rules);
	const hasLab = Boolean(slots?.lab);
	useEffect(() => {
		const element = mounted?.element;
		if (!element || !containers) return;
		const wanted = { rules: hasRules, lab: hasLab };
		for (const name of SLOTS) {
			const div = containers[name];
			if (wanted[name] && div.parentNode !== element) element.appendChild(div);
			if (!wanted[name] && div.parentNode) div.remove();
		}
	}, [mounted, containers, hasRules, hasLab]);

	const activeTool =
		snapshot?.panelMode === 'picking' ? snapshot.activeTool : null;
	const pickGame = enabled?.sandbox?.game;
	const pick = useMemo(
		() =>
			mod && pickGame && store && activeTool
				? mod.resolvePick({
						game: pickGame,
						view,
						activeTool,
						edit: (id, payload) => latest.current?.sandbox?.edit(id, payload),
						endPick: store.endPick,
					})
				: null,
		[mod, pickGame, store, activeTool, view],
	);

	if (!enabled)
		return {
			busy: false,
			pick: null,
			preview: null,
			revision: 0,
			setArenaBusy: noop,
			mount: null,
		};
	return {
		busy: snapshot?.busy ?? false,
		pick,
		preview: (snapshot?.timeline.preview as MatchView<unknown> | null) ?? null,
		revision,
		setArenaBusy,
		mount:
			mounted && containers
				? createElement(
						Fragment,
						null,
						slots?.rules ? createPortal(slots.rules, containers.rules) : null,
						slots?.lab ? createPortal(slots.lab, containers.lab) : null,
					)
				: null,
	};
}
