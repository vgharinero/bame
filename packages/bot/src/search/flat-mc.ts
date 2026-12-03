import {
	type ForwardModel,
	playout,
	type SearchOptionsBase,
	type SearchResult,
	searchResult,
	sortStats,
	startSearch,
} from './model.js';

export interface FlatMonteCarloOptions<TState, TAction>
	extends SearchOptionsBase<TState, TAction> {
	/**
	 * How root actions share the budget: `'ucb1'` (default) focuses rollouts on
	 * promising moves; `'round-robin'` spreads them evenly.
	 */
	selection?: 'ucb1' | 'round-robin';
	/** UCB1 exploration constant on normalized values (default `Math.SQRT2`). */
	exploration?: number;
}

interface Arm<TAction> {
	action: TAction;
	key: string;
	visits: number;
	total: number;
	/** Consecutive illegal applies; arms that never apply are dropped. */
	misses: number;
}

/**
 * Flat Monte Carlo: evaluate each root action by averaging `evaluate` at the
 * end of random (or policy-guided) playouts. No tree is kept, which makes it a
 * robust, cheap upgrade over 1-ply utilities when the immediate score is a
 * poor proxy for long-term value.
 */
export function flatMonteCarlo<TState, TAction>(
	model: ForwardModel<TState, TAction>,
	root: TState,
	options: FlatMonteCarloOptions<TState, TAction> = {},
): SearchResult<TAction> {
	const { budget, random, player, keyOf } = startSearch(model, root, options, {
		iterations: 500,
	});
	if (player === null) return searchResult([], budget);
	const depth = options.rolloutDepth ?? 40;
	const exploration = options.exploration ?? Math.SQRT2;
	const roundRobin = options.selection === 'round-robin';
	const arms: Arm<TAction>[] = [];
	const seen = new Set<string>();
	for (const action of model.actions(root)) {
		const key = keyOf(action);
		if (seen.has(key)) continue;
		seen.add(key);
		arms.push({ action, key, visits: 0, total: 0, misses: 0 });
	}
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	let cursor = 0;
	const pick = (): Arm<TAction> => {
		const unvisited = arms.find((arm) => arm.visits === 0);
		if (unvisited) return unvisited;
		if (roundRobin) return arms[cursor++ % arms.length];
		const total = arms.reduce((sum, arm) => sum + arm.visits, 0);
		const span = max - min || 1;
		let best = arms[0];
		let bestScore = Number.NEGATIVE_INFINITY;
		for (const arm of arms) {
			const score =
				(arm.total / arm.visits - min) / span +
				exploration * Math.sqrt(Math.log(total) / arm.visits);
			if (score > bestScore) {
				bestScore = score;
				best = arm;
			}
		}
		return best;
	};
	while (arms.length && !budget.exhausted()) {
		const arm = pick();
		budget.countIteration();
		const sample = model.determinize
			? model.determinize(root, player, random)
			: root;
		budget.countNode();
		const next = model.apply(sample, arm.action, random);
		if (next === null) {
			arm.misses++;
			// Without hidden information an illegal action is illegal forever.
			if (!model.determinize || (arm.visits === 0 && arm.misses >= 8))
				arms.splice(arms.indexOf(arm), 1);
			continue;
		}
		arm.misses = 0;
		const end = playout(model, next, {
			depth,
			random,
			policy: options.policy,
			budget,
		});
		const value = model.evaluate(end, player);
		if (!Number.isFinite(value))
			throw new Error(`Non-finite evaluation for ${player}: ${value}`);
		arm.visits++;
		arm.total += value;
		if (value < min) min = value;
		if (value > max) max = value;
	}
	return searchResult(
		sortStats(
			arms.map((arm) => ({
				action: arm.action,
				key: arm.key,
				visits: arm.visits,
				value: arm.visits ? arm.total / arm.visits : Number.NEGATIVE_INFINITY,
			})),
		),
		budget,
	);
}
