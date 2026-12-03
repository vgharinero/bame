import {
	canonicalJson,
	compareStrings,
	createGameRandom,
	type GameRandom,
} from '@bame/core';

/** Weighted outcome of a chance event (dice roll, tile draw, card reveal). */
export interface ChanceOutcome<TState> {
	probability: number;
	state: TState;
}

/**
 * A deterministic, side-effect-free game simulator the search algorithms run on.
 * `createCoreModel` builds one from any `@bame/core` game; custom models can
 * wrap faster bespoke simulators.
 */
export interface ForwardModel<TState, TAction> {
	/** Player who must act next, or `null` when the state is terminal. */
	actor(state: TState): string | null;
	/** Candidate actions for `actor(state)`; illegal ones may return `null` from `apply`. */
	actions(state: TState): readonly TAction[];
	/**
	 * Successor state, or `null` if the action is illegal. `random` lets
	 * stochastic models sample chance (dice/bag draws) per call; deterministic
	 * models ignore it. Must not mutate `state`.
	 */
	apply(state: TState, action: TAction, random: GameRandom): TState | null;
	/**
	 * Heuristic value of `state` for `playerId` (higher is better). Called on
	 * terminal states too, so it should rank wins above any heuristic score.
	 */
	evaluate(state: TState, playerId: string): number;
	/**
	 * Exact chance distribution after `action` (Expectimax uses it when present).
	 * Return `undefined` for deterministic transitions.
	 */
	outcomes?(
		state: TState,
		action: TAction,
	): readonly ChanceOutcome<TState>[] | undefined;
	/**
	 * Sample a concrete state consistent with what `observerId` knows (shuffle
	 * unseen cards, redraw hidden tiles). Called once per rollout/iteration.
	 */
	determinize?(state: TState, observerId: string, random: GameRandom): TState;
	/**
	 * `true` when producing `next` (a result of `apply`) drew randomness, so
	 * re-applying the same action may yield a different state. Omit for fully
	 * deterministic models. Expectimax samples only such chance transitions.
	 */
	sampled?(next: TState): boolean;
	/** Canonical action key (default `canonicalJson` from `@bame/core`). */
	key?(action: TAction): string;
}

/** Stop conditions; whichever is hit first ends the search. */
export interface SearchBudget {
	/** Iterations (rollouts / MCTS playouts). */
	iterations?: number;
	/** Calls to `model.apply` across the whole search. */
	nodes?: number;
	/** Wall-clock milliseconds (non-deterministic; prefer `iterations` in tests). */
	timeMs?: number;
}

export interface SearchOptionsBase<TState, TAction> {
	/** Player the search maximizes for (default `model.actor(root)`). */
	playerId?: string;
	budget?: SearchBudget;
	/** Seed string or core `GameRandom`; defaults to the seed `'bame-bot-search'`. */
	random?: GameRandom | string;
	/** Rollout policy for playouts (default uniform random). */
	policy?: RolloutPolicy<TState, TAction>;
	/** Maximum plies a playout simulates before `evaluate` (default `40`). */
	rolloutDepth?: number;
	/** Clock for `timeMs` (default `performance.now`). */
	now?: () => number;
}

/** Picks the next action during a playout. */
export type RolloutPolicy<TState, TAction> = (
	state: TState,
	actions: readonly TAction[],
	actor: string,
	random: GameRandom,
) => TAction;

export interface ActionStats<TAction> {
	action: TAction;
	key: string;
	visits: number;
	/** Mean value for the searching player. */
	value: number;
}

export interface SearchResult<TAction> {
	/** Best action, or `undefined` when the root is terminal / has no legal actions. */
	action: TAction | undefined;
	/** Estimated value of `action` for the searching player. */
	value: number;
	/** Per-root-action statistics, best-first. */
	stats: ActionStats<TAction>[];
	iterations: number;
	nodes: number;
	elapsedMs: number;
	/** Expectimax only: deepest fully searched depth. */
	depth?: number;
}

export interface BudgetTracker {
	readonly nodes: number;
	readonly iterations: number;
	elapsed(): number;
	/** `true` once any budget limit is reached. */
	exhausted(): boolean;
	countNode(): void;
	countIteration(): void;
}

const defaultNow = () => globalThis.performance?.now() ?? Date.now();

export function createBudget(
	budget: SearchBudget = {},
	now: () => number = defaultNow,
	defaults: SearchBudget = { iterations: 1000 },
): BudgetTracker {
	const limits =
		budget.iterations === undefined &&
		budget.nodes === undefined &&
		budget.timeMs === undefined
			? defaults
			: budget;
	const start = now();
	let nodes = 0;
	let iterations = 0;
	return {
		get nodes() {
			return nodes;
		},
		get iterations() {
			return iterations;
		},
		elapsed: () => now() - start,
		exhausted: () =>
			(limits.iterations !== undefined && iterations >= limits.iterations) ||
			(limits.nodes !== undefined && nodes >= limits.nodes) ||
			(limits.timeMs !== undefined && now() - start >= limits.timeMs),
		countNode: () => {
			nodes++;
		},
		countIteration: () => {
			iterations++;
		},
	};
}

export function resolveRandom(random?: GameRandom | string): GameRandom {
	return typeof random === 'object'
		? random
		: createGameRandom(random ?? 'bame-bot-search');
}

/**
 * Shared search prologue: budget, PRNG, the searching player and action keys.
 * `player` is `null` when the root is terminal (nothing to search).
 */
export function startSearch<TState, TAction>(
	model: ForwardModel<TState, TAction>,
	root: TState,
	options: Pick<
		SearchOptionsBase<TState, TAction>,
		'playerId' | 'budget' | 'random' | 'now'
	>,
	defaultBudget: SearchBudget,
) {
	const actor = model.actor(root);
	return {
		budget: createBudget(options.budget, options.now, defaultBudget),
		random: resolveRandom(options.random),
		player: actor === null ? null : (options.playerId ?? actor),
		keyOf: keyFor(model),
	};
}

export function keyFor<TState, TAction>(
	model: ForwardModel<TState, TAction>,
): (action: TAction) => string {
	const { key } = model;
	return key ? (action) => key.call(model, action) : canonicalJson;
}

/**
 * Uniform-random playout from `state` for up to `depth` plies, skipping
 * illegal actions. Returns the final state reached.
 */
export function playout<TState, TAction>(
	model: ForwardModel<TState, TAction>,
	state: TState,
	options: {
		depth: number;
		random: GameRandom;
		policy?: RolloutPolicy<TState, TAction>;
		budget?: BudgetTracker;
	},
): TState {
	const { depth, random, policy = uniformPolicy, budget } = options;
	let current = state;
	for (let ply = 0; ply < depth; ply++) {
		const actor = model.actor(current);
		if (actor === null) break;
		const remaining = [...model.actions(current)];
		let next: TState | null = null;
		while (remaining.length && next === null) {
			const action = policy(current, remaining, actor, random);
			budget?.countNode();
			next = model.apply(current, action, random);
			if (next === null) remaining.splice(remaining.indexOf(action), 1);
		}
		if (next === null) break;
		current = next;
	}
	return current;
}

export const uniformPolicy = <TState, TAction>(
	_state: TState,
	actions: readonly TAction[],
	_actor: string,
	random: GameRandom,
): TAction => random.pick(actions);

/**
 * Epsilon-greedy playout policy: with probability `1 - epsilon` pick the action
 * with the highest `score` for the acting player (ties broken randomly),
 * otherwise a uniform random one. A cheap 1-ply heuristic here usually
 * improves rollout quality far more than extra iterations.
 */
export function greedyPolicy<TState, TAction>(
	score: (state: TState, action: TAction, actor: string) => number,
	epsilon = 0.1,
): RolloutPolicy<TState, TAction> {
	return (state, actions, actor, random) => {
		if (actions.length === 1 || random.chance(epsilon))
			return uniformPolicy(state, actions, actor, random);
		let best: TAction[] = [];
		let bestScore = Number.NEGATIVE_INFINITY;
		for (const action of actions) {
			const value = score(state, action, actor);
			if (value > bestScore) {
				bestScore = value;
				best = [action];
			} else if (value === bestScore) best.push(action);
		}
		return best.length
			? uniformPolicy(state, best, actor, random)
			: uniformPolicy(state, actions, actor, random);
	};
}

/**
 * Sort root statistics best-first: by mean value (`'value'`) or by visit count
 * (`'visits'`, the robust MCTS choice), with the other metric and the canonical
 * key as deterministic tie-breakers.
 */
export function sortStats<TAction>(
	stats: ActionStats<TAction>[],
	by: 'value' | 'visits' = 'value',
): ActionStats<TAction>[] {
	return stats.sort(
		(a, b) =>
			(by === 'value'
				? b.value - a.value || b.visits - a.visits
				: b.visits - a.visits || b.value - a.value) ||
			compareStrings(a.key, b.key),
	);
}

/** Assemble a `SearchResult` from best-first stats; unvisited actions are never chosen. */
export function searchResult<TAction>(
	stats: ActionStats<TAction>[],
	budget: BudgetTracker,
	extra: Pick<SearchResult<TAction>, 'depth'> = {},
): SearchResult<TAction> {
	const best = stats.find((s) => s.visits > 0);
	return {
		action: best?.action,
		value: best?.value ?? Number.NaN,
		stats,
		iterations: budget.iterations,
		nodes: budget.nodes,
		elapsedMs: budget.elapsed(),
		...extra,
	};
}

/**
 * Root actions best-first, ready to feed `runBotStep` as a fallback order
 * (`decide: () => rankedSearchActions(result)`).
 */
export function rankedSearchActions<TAction>(
	result: SearchResult<TAction>,
): TAction[] {
	return result.stats.map((s) => s.action);
}
