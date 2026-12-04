import {
	applyMove,
	type Game,
	type Match,
	type MoveArgs,
	type MoveMap,
} from '../engine/index.js';
import { diffState, type StateDiff } from '../replay/diff.js';
import { initialMatch } from '../replay/timeline.js';

export type ReplayConsistencyReport =
	| { ok: true }
	| {
			ok: false;
			/** Moves applied when the runs diverged (0 = during setup). */
			step: number;
			diff: StateDiff[];
			/** Set when a move failed in one run but not the other. */
			error?: string;
	  };

/**
 * Replay `match.history` twice from its seed and report the first step at
 * which the two runs (state, turn, RNG cursor or result) diverge, then compare
 * the final replay against the stored match. Catches hidden non-determinism
 * such as `Math.random()` or `Date.now()` inside a move.
 */
export const checkReplayConsistency = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
): ReplayConsistencyReport => {
	const snapshot = (m: Match<TState, TConfig>) => ({
		state: m.state,
		turn: m.turn,
		rngState: m.rngState,
		status: m.status,
		result: m.result,
	});
	let a = initialMatch(game, match);
	let b = initialMatch(game, match);
	let diff = diffState(snapshot(a), snapshot(b));
	if (diff.length > 0) return { ok: false, step: 0, diff };
	for (let i = 0; i < match.history.length; i++) {
		const record = match.history[i];
		const run = (m: Match<TState, TConfig>) =>
			applyMove(
				game,
				m,
				record.playerId,
				record.move as keyof TMoves & string,
				record.args as MoveArgs<TMoves[keyof TMoves & string]>,
				record.timestamp,
			);
		const outA = run(a);
		const outB = run(b);
		if (!outA.ok || !outB.ok) {
			// A move that fails in a replay means the recorded history no longer applies.
			const failed = outA.ok ? outB : outA;
			return {
				ok: false,
				step: i + 1,
				diff: [],
				error: failed.ok ? undefined : failed.error,
			};
		}
		a = outA.match;
		b = outB.match;
		diff = diffState(snapshot(a), snapshot(b));
		if (diff.length > 0) return { ok: false, step: i + 1, diff };
	}
	diff = diffState(snapshot(a), snapshot(match));
	if (diff.length > 0) return { ok: false, step: match.history.length, diff };
	return { ok: true };
};
