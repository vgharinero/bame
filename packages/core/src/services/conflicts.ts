import { BameError } from '../engine/errors.js';
import { VersionConflictError } from '../store/types.js';

/** Attempts per optimistic-concurrency write before giving up. */
export const MAX_CONFLICT_ATTEMPTS = 5;

/**
 * Optimistic-concurrency loop: run `attempt` (read → validate → versioned
 * write) again whenever the write loses a race with `VersionConflictError`.
 * Any other error propagates. After `MAX_CONFLICT_ATTEMPTS` lost races it
 * returns `exhausted()`, or throws a `CONFLICT` `BameError` with the given
 * message.
 */
export async function retryOnConflict<T>(
	attempt: () => Promise<T>,
	exhausted: string | (() => T) = 'Concurrent update; please retry',
): Promise<T> {
	for (let i = 1; ; i++) {
		try {
			return await attempt();
		} catch (error) {
			if (!(error instanceof VersionConflictError)) throw error;
			if (i < MAX_CONFLICT_ATTEMPTS) continue;
			if (typeof exhausted === 'function') return exhausted();
			throw new BameError({ code: 'CONFLICT', message: exhausted });
		}
	}
}
