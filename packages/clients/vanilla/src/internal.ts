import {
	type BameClientRuntime,
	type BameRuntime,
	type ErrorDetails,
	type ErrorResult,
	getErrorDetails,
	type MatchView,
	type MoveArgs,
	type MoveMap,
	type Unsubscribe,
} from '@bame/core';

export type ConnectionState =
	| 'disconnected'
	| 'connecting'
	| 'connected'
	| 'reconnecting'
	| 'error';

export type BoundMoves<
	// biome-ignore lint/suspicious/noExplicitAny: generic default
	TMoves extends MoveMap<any>,
	TView = unknown,
> = {
	[K in keyof TMoves & string]: (
		...args: MoveArgs<TMoves[K]>
	) => Promise<{ ok: true; view: MatchView<TView> } | ErrorResult>;
};

export interface ReadableStore<T> {
	getSnapshot(): T;
	subscribe(listener: (snapshot: T) => void): Unsubscribe;
	destroy(): void;
}

export function createListenerSet<T>(computeSnapshot: () => T) {
	const listeners = new Set<(snapshot: T) => void>();
	let snapshot = computeSnapshot();
	return {
		getSnapshot(): T {
			return snapshot;
		},
		subscribe(listener: (snapshot: T) => void): Unsubscribe {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		emit() {
			snapshot = computeSnapshot();
			for (const listener of listeners) {
				listener(snapshot);
			}
		},
		clear() {
			listeners.clear();
		},
	};
}

export function toErrorFailure(
	err: unknown,
	fallback: string,
): { error: string; errorDetails: ErrorDetails | null } {
	return {
		error: err instanceof Error ? err.message : fallback,
		errorDetails: getErrorDetails(err) ?? null,
	};
}

export function isBameClientRuntime(
	bame: BameRuntime,
): bame is BameClientRuntime {
	return (
		'checkVersion' in bame &&
		typeof bame.checkVersion === 'function' &&
		'getVersionState' in bame &&
		typeof bame.getVersionState === 'function' &&
		'subscribeVersion' in bame &&
		typeof bame.subscribeVersion === 'function'
	);
}

/** Scope a runtime with an `AbortSignal` when backed by `BameClientRuntime`. */
export function withAbortSignal(
	bame: BameRuntime,
	signal?: AbortSignal,
): BameRuntime {
	if (
		signal &&
		'withOptions' in bame &&
		typeof bame.withOptions === 'function'
	) {
		return bame.withOptions({ signal });
	}
	return bame;
}

/** True for standard DOM `AbortError` or client transport `REQUEST_ABORTED`. */
export function isAbortError(err: unknown): boolean {
	return (
		(err instanceof Error && err.name === 'AbortError') ||
		getErrorDetails(err)?.code === 'REQUEST_ABORTED'
	);
}

export type PersistStorageMode = 'local' | 'session' | false;

/** A random UUID where `crypto.randomUUID` exists (secure contexts), else `undefined`. */
export const randomUuid = (): string | undefined =>
	globalThis.crypto?.randomUUID?.();

function generateGuestId(): string {
	const suffix =
		randomUuid()?.slice(0, 8) ?? Math.random().toString(36).slice(2, 10);
	return `Guest-${suffix}`;
}

/** Resolve or create a persisted guest/user ID for browser storage modes. */
export function resolvePersistedUserId(
	persist: PersistStorageMode = 'local',
	storageKey = 'bame:userId',
	fallback?: string,
): string {
	if (persist === false || typeof window === 'undefined') {
		return fallback ?? generateGuestId();
	}
	try {
		const storage = persist === 'session' ? sessionStorage : localStorage;
		const existing = storage.getItem(storageKey)?.trim();
		if (existing) return existing;
		const created = fallback ?? generateGuestId();
		storage.setItem(storageKey, created);
		return created;
	} catch {
		return fallback ?? generateGuestId();
	}
}

/** Persist an active user ID when storage persistence is enabled. */
export function writePersistedUserId(
	persist: PersistStorageMode,
	storageKey: string,
	userId: string,
): void {
	if (persist === false || typeof window === 'undefined') return;
	try {
		const storage = persist === 'session' ? sessionStorage : localStorage;
		storage.setItem(storageKey, userId);
	} catch {
		// Ignore storage access errors.
	}
}

/**
 * `T` with the `K` fields made optional, for framework bindings whose
 * hooks fall back to context (e.g. the signed-in `userId` or the runtime).
 */
export type PartialKeys<T, K extends keyof T> = Omit<T, K> &
	Partial<Pick<T, K>>;

/**
 * Run `tick` every `intervalMs` after the previous tick settles, while
 * `isActive()` holds. Returns a stop function.
 */
export function startPolling(
	intervalMs: number,
	tick: () => Promise<void>,
	isActive: () => boolean,
): () => void {
	let timer: ReturnType<typeof setTimeout> | null = null;
	const schedule = () => {
		timer = setTimeout(async () => {
			if (!isActive()) return;
			await tick();
			if (isActive()) schedule();
		}, intervalMs);
	};
	schedule();
	return () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};
}
