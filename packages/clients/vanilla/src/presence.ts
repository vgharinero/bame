import type { BameRuntime, PresenceEntry, PresenceStatus } from '@bame/core';
import { browserDocument, browserWindow, listen } from './browser.js';
import { createListenerSet, type ReadableStore } from './internal.js';

export interface PresenceStoreOptions {
	userId: string;
	scope: string | null;
	enabled?: boolean;
	heartbeatMs?: number;
	/** Optional roster IDs pre-populated as `'offline'` when absent from live presence. */
	playerIds?: readonly string[];
}

export interface PresenceStore
	extends ReadableStore<Record<string, PresenceStatus>> {
	update(options: PresenceStoreOptions): void;
}

function currentWindowPresence(): PresenceStatus {
	if (typeof document === 'undefined') return 'online';
	return document.visibilityState === 'visible' && document.hasFocus()
		? 'online'
		: 'away';
}

/**
 * Framework-agnostic live presence store managing heartbeats, window
 * visibility/focus reporting, expiry, and offline defaults.
 */
export function createPresenceStore(
	bame: BameRuntime,
	initialOptions: PresenceStoreOptions,
): PresenceStore {
	let options = { ...initialOptions };
	let entries: Record<string, PresenceEntry> = {};
	let simulated: Record<string, PresenceStatus> = {};
	let localStatus: PresenceStatus = currentWindowPresence();
	let disposed = false;
	let cleanupBinding: (() => void) | undefined;

	const getSnapshot = (): Record<string, PresenceStatus> => {
		const enabled = options.enabled ?? true;
		if (!enabled || !options.scope || !options.userId) return {};
		const now = Date.now();
		const map: Record<string, PresenceStatus> = {};
		if (options.playerIds) {
			for (const id of options.playerIds) {
				if (id) map[id] = 'offline';
			}
		}
		for (const [id, entry] of Object.entries(entries)) {
			map[id] =
				entry.status !== 'offline' && entry.expiresAt <= now
					? 'offline'
					: entry.status;
		}
		map[options.userId] = localStatus;
		for (const [id, status] of Object.entries(simulated)) {
			map[id] = status;
		}
		return map;
	};
	const emitter = createListenerSet(getSnapshot);

	const bind = () => {
		cleanupBinding?.();
		cleanupBinding = undefined;
		entries = {};
		simulated = {};
		const enabled = options.enabled ?? true;
		const scope = options.scope;
		const userId = options.userId;
		const heartbeatMs = options.heartbeatMs ?? 15_000;

		if (disposed || !enabled || !scope || !userId || !bame.presence) {
			emitter.emit();
			return;
		}

		let cancelled = false;
		const presence = bame.presence;

		const mergeEntries = (
			incoming: Record<string, PresenceEntry>,
			nextSimulated: Record<string, PresenceStatus> = {},
		) => {
			if (cancelled || disposed) return;
			const next = { ...entries };
			let changed = JSON.stringify(nextSimulated) !== JSON.stringify(simulated);
			if (changed) simulated = nextSimulated;
			for (const [id, entry] of Object.entries(incoming)) {
				if (Object.hasOwn(nextSimulated, id)) continue;
				const existing = next[id];
				if (!existing || entry.updatedAt >= existing.updatedAt) {
					next[id] = entry;
					changed = true;
				}
			}
			if (changed) {
				entries = next;
				emitter.emit();
			}
		};

		const pushStatus = (status: PresenceStatus) => {
			if (cancelled || disposed) return;
			localStatus = status;
			emitter.emit();
			void presence
				.report({ scope, userId, status })
				.then((snap) => mergeEntries(snap.entries, snap.simulated))
				.catch(() => {});
		};

		const syncSnapshot = () => {
			void presence
				.get(scope, userId)
				.then((snap) => mergeEntries(snap.entries, snap.simulated))
				.catch(() => {});
		};

		const unsub = presence.subscribe(
			scope,
			(snap) => mergeEntries(snap.entries, snap.simulated),
			{
				userId,
				onReady: () => {
					syncSnapshot();
					pushStatus(currentWindowPresence());
				},
			},
		);

		pushStatus(currentWindowPresence());
		syncSnapshot();

		const onVisibility = () => pushStatus(currentWindowPresence());
		const onPageHide = () => {
			void presence
				.report({ scope, userId, status: 'offline' })
				.catch(() => {});
		};
		const listeners = [
			listen(browserDocument(), 'visibilitychange', onVisibility),
			listen(browserWindow(), ['focus', 'blur'], onVisibility),
			listen(browserWindow(), 'pagehide', onPageHide),
		];

		const heartbeat = setInterval(() => {
			pushStatus(currentWindowPresence());
			const now = Date.now();
			let changed = false;
			const next = { ...entries };
			for (const [id, entry] of Object.entries(entries)) {
				if (entry.status !== 'offline' && entry.expiresAt <= now) {
					next[id] = {
						...entry,
						status: 'offline',
						updatedAt: entry.expiresAt,
					};
					changed = true;
				}
			}
			if (changed) {
				entries = next;
				emitter.emit();
			}
		}, heartbeatMs);

		cleanupBinding = () => {
			cancelled = true;
			clearInterval(heartbeat);
			unsub();
			for (const stop of listeners) stop();
			void presence
				.report({ scope, userId, status: 'offline' })
				.catch(() => {});
		};
	};

	bind();

	return {
		getSnapshot: emitter.getSnapshot,
		subscribe: emitter.subscribe,
		update(next: PresenceStoreOptions) {
			const prev = options;
			const prevPlayers = prev.playerIds?.join('\0') ?? '';
			const nextPlayers = next.playerIds?.join('\0') ?? '';
			options = { ...next };

			if (
				prev.scope !== next.scope ||
				prev.userId !== next.userId ||
				(prev.enabled ?? true) !== (next.enabled ?? true) ||
				(prev.heartbeatMs ?? 15_000) !== (next.heartbeatMs ?? 15_000)
			) {
				bind();
			} else if (prevPlayers !== nextPlayers) {
				emitter.emit();
			}
		},
		destroy() {
			disposed = true;
			cleanupBinding?.();
			emitter.clear();
		},
	};
}
