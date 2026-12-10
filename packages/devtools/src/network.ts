import {
	type BameRuntime,
	BameTransportError,
	DEFAULT_PRESENCE_TTL_MS,
	type PresenceSnapshot,
	type PresenceStatus,
} from '@bame/core';
import type { DevtoolsSnapshot, DevtoolsStore } from './store.js';

/** Override keys read by `withNetworkSimulation`. */
export const NETWORK_OVERRIDES = {
	/** Delay (ms) before every call and every subscription update. */
	latencyMs: 'network.latencyMs',
	/** Number of upcoming mutating calls (moves, saves, ...) to fail; decremented. */
	failNext: 'network.failNext',
	/** Reject every call and drop subscription updates. */
	offline: 'network.offline',
	/** Prefix for `presence.<playerId>`: `'online' | 'away' | 'offline'`. */
	presencePrefix: 'presence.',
} as const;

export interface NetworkSimulationOptions {
	now?: () => number;
	setTimeout?: (callback: () => void, ms: number) => unknown;
}

const PRESENCE: readonly PresenceStatus[] = ['online', 'away', 'offline'];
const READ_METHOD = /^(get|list|preview|subscribe)/;

type AnyFn = (...args: unknown[]) => unknown;

/**
 * Wrap a runtime with dev-only client-side network simulation driven by the
 * devtools store overrides: latency, failing saves, offline mode and fake
 * presence. Nothing is recorded in the match; remove the wrapper to disable it.
 */
export function withNetworkSimulation<TRuntime extends BameRuntime>(
	runtime: TRuntime,
	store: DevtoolsStore,
	options: NetworkSimulationOptions = {},
): TRuntime {
	const now = options.now ?? (() => Date.now());
	const schedule =
		options.setTimeout ??
		((callback: () => void, ms: number) => globalThis.setTimeout(callback, ms));

	const read = () => store.getSnapshot().overrides;
	const latency = () => {
		const value = read()[NETWORK_OVERRIDES.latencyMs];
		return typeof value === 'number' && value > 0 ? value : 0;
	};
	const offline = () => read()[NETWORK_OVERRIDES.offline] === true;
	const wait = (ms: number) =>
		ms > 0
			? new Promise<void>((resolve) => schedule(resolve, ms))
			: Promise.resolve();

	const presenceOverrides = (
		overrides: DevtoolsSnapshot['overrides'] = read(),
	) => {
		const out: Record<string, PresenceStatus> = {};
		for (const [key, value] of Object.entries(overrides))
			if (
				key.startsWith(NETWORK_OVERRIDES.presencePrefix) &&
				PRESENCE.includes(value as PresenceStatus)
			)
				out[key.slice(NETWORK_OVERRIDES.presencePrefix.length)] =
					value as PresenceStatus;
		return out;
	};
	const patchPresence = (snapshot: PresenceSnapshot): PresenceSnapshot => {
		const forced = presenceOverrides();
		if (Object.keys(forced).length === 0) return snapshot;
		const at = now();
		const entries = { ...snapshot.entries };
		for (const [userId, status] of Object.entries(forced))
			entries[userId] = {
				userId,
				status,
				updatedAt: at,
				expiresAt: at + DEFAULT_PRESENCE_TTL_MS,
			};
		return { ...snapshot, entries, simulated: forced };
	};

	const failure = (code: string, message: string) =>
		new BameTransportError(message, undefined, code);

	const call = async (
		method: string,
		fn: AnyFn,
		args: unknown[],
	): Promise<unknown> => {
		await wait(latency());
		if (offline())
			throw failure('NETWORK_OFFLINE', 'Simulated network: offline');
		if (!READ_METHOD.test(method)) {
			const pending = read()[NETWORK_OVERRIDES.failNext];
			if (typeof pending === 'number' && pending > 0) {
				if (pending > 1)
					store.setOverride(NETWORK_OVERRIDES.failNext, pending - 1);
				else store.clearOverride(NETWORK_OVERRIDES.failNext);
				throw failure(
					'NETWORK_SIMULATED_FAILURE',
					`Simulated network failure: ${method}`,
				);
			}
		}
		return fn(...args);
	};

	interface PresenceSubscription {
		scope: string;
		callback: (snapshot: PresenceSnapshot) => unknown;
		last?: PresenceSnapshot;
	}
	interface TrackedSubscription {
		active: boolean;
		onReady?: () => void;
		onError?: (error: unknown) => void;
	}
	const presenceSubscriptions = new Set<PresenceSubscription>();
	const activeSubscriptions = new Set<TrackedSubscription>();
	let lastPresence = JSON.stringify(presenceOverrides());
	let wasOffline = offline();

	const deliver = (callback: AnyFn) => {
		return (...payload: unknown[]) => {
			if (offline()) return;
			const ms = latency();
			if (ms === 0) return callback(...payload);
			schedule(() => {
				if (!offline()) void callback(...payload);
			}, ms);
		};
	};

	const isSubscriptionOptions = (
		arg: unknown,
	): arg is { onReady?: () => void; onError?: (error: unknown) => void } =>
		typeof arg === 'object' &&
		arg !== null &&
		!Array.isArray(arg) &&
		('onReady' in arg || 'onError' in arg || 'userId' in arg);

	const wrapSubscriptionArgs = (
		args: unknown[],
	): { args: unknown[]; entry?: TrackedSubscription } => {
		const last = args.at(-1);
		if (!isSubscriptionOptions(last)) return { args };
		const entry: TrackedSubscription = {
			active: true,
			onReady: last.onReady,
			onError: last.onError,
		};
		activeSubscriptions.add(entry);
		const wrapped = {
			...last,
			...(last.onReady
				? {
						onReady: () => {
							if (!entry.active || offline()) return;
							const ms = latency();
							if (ms === 0) last.onReady?.();
							else
								schedule(() => {
									if (entry.active && !offline()) last.onReady?.();
								}, ms);
						},
					}
				: {}),
			...(last.onError
				? {
						onError: (err: unknown) => {
							if (!entry.active) return;
							last.onError?.(err);
						},
					}
				: {}),
		};
		return { args: [...args.slice(0, -1), wrapped], entry };
	};

	store.subscribe((snapshot) => {
		const nowOffline = snapshot.overrides[NETWORK_OVERRIDES.offline] === true;
		if (nowOffline !== wasOffline) {
			wasOffline = nowOffline;
			if (nowOffline) {
				const err = failure('NETWORK_OFFLINE', 'Simulated network: offline');
				for (const sub of activeSubscriptions)
					if (sub.active) sub.onError?.(err);
			} else {
				const notifyReady = () => {
					if (offline()) return;
					for (const sub of activeSubscriptions)
						if (sub.active) sub.onReady?.();
				};
				const ms = latency();
				if (ms === 0) notifyReady();
				else schedule(notifyReady, ms);
			}
		}
		const current = JSON.stringify(presenceOverrides(snapshot.overrides));
		if (current === lastPresence) return;
		lastPresence = current;
		if (nowOffline) return;
		for (const sub of presenceSubscriptions)
			void sub.callback(
				patchPresence(sub.last ?? { scope: sub.scope, entries: {} }),
			);
	});

	const wrapService = <T extends object>(name: string, service: T): T => {
		const wrapped: Record<string, unknown> = {};
		for (const key of Object.keys(service)) {
			const value = (service as Record<string, unknown>)[key];
			if (typeof value !== 'function') {
				wrapped[key] = value;
				continue;
			}
			const fn = (value as AnyFn).bind(service);
			if (name === 'presence' && key === 'subscribe') {
				wrapped[key] = (
					scope: string,
					callback: (snapshot: PresenceSnapshot) => unknown,
					...rest: unknown[]
				) => {
					const sub: PresenceSubscription = { scope, callback };
					presenceSubscriptions.add(sub);
					const { args: wrappedRest, entry } = wrapSubscriptionArgs(rest);
					const unsubscribe = fn(
						scope,
						deliver((snapshot) => {
							sub.last = snapshot as PresenceSnapshot;
							return callback(patchPresence(snapshot as PresenceSnapshot));
						}),
						...wrappedRest,
					) as () => void;
					return () => {
						presenceSubscriptions.delete(sub);
						if (entry) {
							entry.active = false;
							activeSubscriptions.delete(entry);
						}
						unsubscribe();
					};
				};
			} else if (key.startsWith('subscribe')) {
				wrapped[key] = (...args: unknown[]) => {
					const { args: wrappedRest, entry } = wrapSubscriptionArgs(args);
					const unsubscribe = fn(
						...wrappedRest.map((arg) =>
							typeof arg === 'function' ? deliver(arg as AnyFn) : arg,
						),
					) as () => void;
					return () => {
						if (entry) {
							entry.active = false;
							activeSubscriptions.delete(entry);
						}
						unsubscribe();
					};
				};
			} else if (name === 'presence' && (key === 'get' || key === 'report')) {
				wrapped[key] = async (...args: unknown[]) =>
					patchPresence((await call(key, fn, args)) as PresenceSnapshot);
			} else {
				wrapped[key] = (...args: unknown[]) => call(key, fn, args);
			}
		}
		return wrapped as T;
	};

	const out: Record<string, unknown> = { ...(runtime as object) };
	for (const name of ['lobbies', 'matches', 'profiles', 'presence'] as const)
		out[name] = wrapService(name, runtime[name]);
	return out as TRuntime;
}
