import {
	applyRecord,
	type Game,
	initialMatch,
	type Match,
	type MoveMap,
	turnDeadline,
} from '../engine/index.js';
import { type DiffStateOptions, diffState, type StateDiff } from './diff.js';

export interface TimelineOptions {
	/** Cache a replayed match every N steps (default 25) so `at()` stays cheap. */
	checkpointEvery?: number;
}

export interface BrokenStep {
	/** Step whose move (`history[step - 1]`) no longer applies under the current rules. */
	step: number;
	error: string;
}

/**
 * Read-only, random-access view over a match's history ("time travel").
 *
 * A move that no longer applies under the current rules is skipped (and listed
 * in `broken`); later steps continue from the last valid state. `at(step)`'s
 * history therefore only holds the moves that applied.
 */
export interface Timeline<TState = unknown, TConfig = unknown> {
	/** Number of recorded moves (`history.length`); valid steps are `0..length`. */
	readonly length: number;
	/** The match as it was after `step` moves (0 = right after setup). */
	at(step: number): Match<TState, TConfig>;
	state(step: number): TState;
	diff(a: number, b: number, options?: DiffStateOptions): StateDiff[];
	readonly broken: readonly BrokenStep[];
	/**
	 * Branch the match at `step` (what `at(step)` shows) as a new version that
	 * can continue from there. Pure; persisting the fork is the caller's job.
	 */
	fork(step: number, options?: { now?: number }): Match<TState, TConfig>;
}

/**
 * Build a time-travel timeline for any match (sandbox or not). Works on the
 * raw `Match` (seed + history), so it is local/server-side only; it never
 * mutates the input and never persists anything.
 */
export function createTimeline<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	options: TimelineOptions = {},
): Timeline<TState, TConfig> {
	const every = Math.max(1, Math.floor(options.checkpointEvery ?? 25));
	const history = structuredClone(match.history);
	const brokenSteps = new Map<number, string>();
	const checkpoints = new Map<number, Match<TState, TConfig>>();

	const step = (current: Match<TState, TConfig>, index: number) => {
		const outcome = applyRecord(game, current, history[index]);
		if (outcome.ok) return outcome.match;
		brokenSteps.set(index + 1, outcome.error);
		return current;
	};

	// One eager pass discovers broken steps and seeds the checkpoint cache.
	let current = initialMatch(game, match);
	checkpoints.set(0, current);
	for (let i = 0; i < history.length; i++) {
		current = step(current, i);
		if ((i + 1) % every === 0) checkpoints.set(i + 1, current);
	}
	checkpoints.set(history.length, current);

	const clamp = (n: number) =>
		Math.max(0, Math.min(Math.trunc(n), history.length));

	const at = (target: number): Match<TState, TConfig> => {
		const to = clamp(target);
		let from = to;
		while (!checkpoints.has(from)) from--;
		let result = checkpoints.get(from) as Match<TState, TConfig>;
		for (let i = from; i < to; i++) result = step(result, i);
		return structuredClone(result);
	};

	const broken = [...brokenSteps]
		.sort(([a], [b]) => a - b)
		.map(([s, error]) => ({ step: s, error }));

	return {
		length: history.length,
		at,
		state: (n) => at(n).state,
		diff: (a, b, diffOptions) =>
			diffState(at(a).state, at(b).state, diffOptions),
		broken,
		fork: (n, forkOptions = {}) => {
			const now = forkOptions.now ?? Date.now();
			// The replayed deadline has passed, and answers sent before the fork are void.
			const { deadline: _, waitingSince: __, ...base } = at(n);
			const deadline = turnDeadline(game, base, now);
			return {
				...base,
				...(match.lobbyId ? { lobbyId: match.lobbyId } : {}),
				...(match.receipts
					? { receipts: structuredClone(match.receipts) }
					: {}),
				...(deadline === undefined ? {} : { deadline }),
				version: match.version + 1,
				updatedAt: now,
			};
		},
	};
}

/** `createTimeline(game, match).fork(step)`: branch a match at `step`. */
export function forkMatch<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	step: number,
	options: { now?: number } = {},
): Match<TState, TConfig> {
	return createTimeline(game, match).fork(step, options);
}
