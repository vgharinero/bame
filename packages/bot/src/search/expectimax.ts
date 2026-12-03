import type { GameRandom } from '@bame/core';
import {
	type ActionStats,
	type BudgetTracker,
	type ForwardModel,
	type SearchBudget,
	type SearchResult,
	searchResult,
	sortStats,
	startSearch,
} from './model.js';

export interface ExpectimaxOptions {
	/** Player the search maximizes for (default `model.actor(root)`). */
	playerId?: string;
	/** Maximum plies; iterative deepening stops earlier when the budget runs out (default `3`). */
	depth?: number;
	/** Default budget: `{ nodes: 20_000 }`. `iterations` caps completed deepening passes. */
	budget?: SearchBudget;
	random?: GameRandom | string;
	now?: () => number;
	/**
	 * How opponents are modelled:
	 * - `'paranoid'` (default): they minimize the searching player's value.
	 * - `'average'`: they act uniformly at random (an expectation node).
	 */
	opponents?: 'paranoid' | 'average';
	/**
	 * Samples per chance transition (one where `model.sampled` reports a
	 * random draw) for models without `outcomes` (default `6`). Deterministic
	 * transitions are always applied once.
	 */
	chanceSamples?: number;
	/** Determinized root samples averaged per depth when the model has `determinize` (default `4`). */
	determinizations?: number;
}

class BudgetExhausted extends Error {}

/**
 * Depth-limited Expectimax with iterative deepening. Max nodes for the
 * searching player, min/average nodes for opponents, and expectation nodes for
 * chance — enumerated exactly via `model.outcomes` (e.g. a dice-sum table or
 * a known bag of tiles), or sampled when `model.sampled` reports a random draw
 * (dice/shuffles in `@bame/core` models).
 * Returns the deepest fully completed depth, so any budget yields an answer.
 */
export function expectimax<TState, TAction>(
	model: ForwardModel<TState, TAction>,
	root: TState,
	options: ExpectimaxOptions = {},
): SearchResult<TAction> {
	const { budget, random, player, keyOf } = startSearch(model, root, options, {
		nodes: 20_000,
	});
	const maxDepth = Math.max(1, options.depth ?? 3);
	const paranoid = (options.opponents ?? 'paranoid') === 'paranoid';
	const samples = Math.max(1, options.chanceSamples ?? 6);
	const roots = model.determinize
		? Math.max(1, options.determinizations ?? 4)
		: 1;

	let stats: ActionStats<TAction>[] = [];
	let completedDepth = 0;
	if (player === null)
		return searchResult(stats, budget, { depth: completedDepth });

	const step = (tracker: BudgetTracker) => {
		if (tracker.exhausted()) throw new BudgetExhausted();
		tracker.countNode();
	};

	const nodeValue = (state: TState, depth: number): number => {
		const actor = model.actor(state);
		if (actor === null || depth === 0) return model.evaluate(state, player);
		let best: number | undefined;
		let sum = 0;
		let count = 0;
		for (const action of model.actions(state)) {
			const value = chanceValue(state, action, depth);
			if (value === undefined) continue;
			count++;
			sum += value;
			if (
				best === undefined ||
				(actor === player || !paranoid ? value > best : value < best)
			)
				best = value;
		}
		if (best === undefined) return model.evaluate(state, player);
		return actor === player || paranoid ? best : sum / count;
	};

	const chanceValue = (
		state: TState,
		action: TAction,
		depth: number,
	): number | undefined => {
		const outcomes = model.outcomes?.(state, action);
		if (outcomes) {
			let total = 0;
			let mass = 0;
			for (const outcome of outcomes) {
				if (outcome.probability <= 0) continue;
				step(budget);
				total += outcome.probability * nodeValue(outcome.state, depth - 1);
				mass += outcome.probability;
			}
			return mass > 0 ? total / mass : undefined;
		}
		step(budget);
		const first = model.apply(state, action, random);
		if (first === null) return undefined;
		let total = nodeValue(first, depth - 1);
		if (!model.sampled?.(first)) return total;
		for (let i = 1; i < samples; i++) {
			step(budget);
			const next = model.apply(state, action, random);
			if (next === null) return undefined;
			total += nodeValue(next, depth - 1);
		}
		return total / samples;
	};

	for (let depth = 1; depth <= maxDepth; depth++) {
		if (budget.exhausted()) break;
		const totals = new Map<
			string,
			{ action: TAction; sum: number; n: number }
		>();
		try {
			for (let r = 0; r < roots; r++) {
				const sample = model.determinize
					? model.determinize(root, player, random)
					: root;
				for (const action of model.actions(sample)) {
					const value = chanceValue(sample, action, depth);
					if (value === undefined) continue;
					const key = keyOf(action);
					const entry = totals.get(key) ?? { action, sum: 0, n: 0 };
					entry.sum += value;
					entry.n++;
					totals.set(key, entry);
				}
			}
		} catch (error) {
			if (error instanceof BudgetExhausted) break;
			throw error;
		}
		budget.countIteration();
		stats = sortStats(
			[...totals].map(([key, entry]) => ({
				action: entry.action,
				key,
				visits: entry.n,
				value: entry.sum / entry.n,
			})),
		);
		completedDepth = depth;
		if (!stats.length) break;
	}
	return searchResult(stats, budget, { depth: completedDepth });
}
