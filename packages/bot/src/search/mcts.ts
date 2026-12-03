import {
	type ForwardModel,
	playout,
	type SearchOptionsBase,
	type SearchResult,
	searchResult,
	sortStats,
	startSearch,
} from './model.js';

export interface MctsOptions<TState, TAction>
	extends SearchOptionsBase<TState, TAction> {
	/** UCT exploration constant on normalized rewards (default `Math.SQRT2`). */
	exploration?: number;
	/** Maximum tree depth before switching to playouts (default unlimited). */
	maxTreeDepth?: number;
	/**
	 * Final move choice: `'robust'` (default) takes the most-visited child,
	 * `'max'` the highest mean value.
	 */
	finalSelection?: 'robust' | 'max';
}

interface Node<TAction> {
	action: TAction | undefined;
	key: string;
	/** Player who chose `action` (rewards are stored from their perspective). */
	actor: string | null;
	visits: number;
	total: number;
	/** Times this node's action was available when its parent was visited. */
	availability: number;
	children: Map<string, Node<TAction>>;
}

const newNode = <TAction>(
	action: TAction | undefined,
	key: string,
	actor: string | null,
): Node<TAction> => ({
	action,
	key,
	actor,
	visits: 0,
	total: 0,
	availability: 0,
	children: new Map(),
});

/**
 * Open-loop Monte Carlo Tree Search (UCT) with multi-player (max-n) backups.
 *
 * - Every node stores rewards for the player who acted, so each opponent plays
 *   for itself — the right model for N-player games.
 * - The tree is keyed by action sequences and states are re-simulated each
 *   iteration, so chance (dice, draws) is sampled naturally and hidden
 *   information is handled by `model.determinize` (single-observer ISMCTS with
 *   availability counts).
 */
export function mcts<TState, TAction>(
	model: ForwardModel<TState, TAction>,
	root: TState,
	options: MctsOptions<TState, TAction> = {},
): SearchResult<TAction> {
	const { budget, random, player, keyOf } = startSearch(model, root, options, {
		iterations: 1000,
	});
	if (player === null) return searchResult([], budget);
	const exploration = options.exploration ?? Math.SQRT2;
	const rolloutDepth = options.rolloutDepth ?? 40;
	const maxTreeDepth = options.maxTreeDepth ?? Number.POSITIVE_INFINITY;
	const tree = newNode<TAction>(undefined, '', null);
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;

	const uct = (child: Node<TAction>): number => {
		if (child.visits === 0) return Number.POSITIVE_INFINITY;
		const span = max - min || 1;
		return (
			(child.total / child.visits - min) / span +
			exploration *
				Math.sqrt(Math.log(Math.max(1, child.availability)) / child.visits)
		);
	};

	while (!budget.exhausted()) {
		budget.countIteration();
		let state = model.determinize
			? model.determinize(root, player, random)
			: root;
		let node = tree;
		const path: Node<TAction>[] = [tree];
		let expanded = false;

		// Selection + expansion
		for (let depth = 0; depth < maxTreeDepth && !expanded; depth++) {
			const actor = model.actor(state);
			if (actor === null) break;
			const available = new Map<string, TAction>();
			for (const action of model.actions(state)) {
				const key = keyOf(action);
				if (!available.has(key)) available.set(key, action);
			}
			let next: TState | null = null;
			let chosen: Node<TAction> | undefined;
			while (available.size && next === null) {
				const untried = [...available.keys()].filter(
					(key) => !node.children.has(key),
				);
				let key = '';
				if (untried.length) {
					key = random.pick(untried);
				} else {
					let best = Number.NEGATIVE_INFINITY;
					for (const candidate of available.keys()) {
						const score = uct(node.children.get(candidate) as Node<TAction>);
						if (score > best) {
							best = score;
							key = candidate;
						}
					}
				}
				const action = available.get(key) as TAction;
				budget.countNode();
				next = model.apply(state, action, random);
				if (next === null) {
					available.delete(key);
					continue;
				}
				chosen = node.children.get(key);
				if (!chosen) {
					chosen = newNode(action, key, actor);
					node.children.set(key, chosen);
					expanded = true;
				}
			}
			// ISMCTS availability: every sibling legal in this sample was "on offer".
			for (const candidate of available.keys()) {
				const child = node.children.get(candidate);
				if (child) child.availability++;
			}
			if (next === null || !chosen) break;
			state = next;
			node = chosen;
			path.push(node);
		}

		// Simulation
		const end = playout(model, state, {
			depth: rolloutDepth,
			random,
			policy: options.policy,
			budget,
		});

		// Backpropagation (max-n: each node keeps its own actor's reward)
		const rewards = new Map<string, number>();
		const reward = (playerId: string) => {
			let value = rewards.get(playerId);
			if (value === undefined) {
				value = model.evaluate(end, playerId);
				if (!Number.isFinite(value))
					throw new Error(`Non-finite evaluation for ${playerId}: ${value}`);
				rewards.set(playerId, value);
				if (value < min) min = value;
				if (value > max) max = value;
			}
			return value;
		};
		tree.visits++;
		for (let i = 1; i < path.length; i++) {
			const visited = path[i];
			visited.visits++;
			visited.total += reward(visited.actor as string);
		}
		if (path.length === 1) reward(player);
	}

	return searchResult(
		sortStats(
			[...tree.children.values()].map((child) => ({
				action: child.action as TAction,
				key: child.key,
				visits: child.visits,
				value: child.visits
					? child.total / child.visits
					: Number.NEGATIVE_INFINITY,
			})),
			options.finalSelection === 'max' ? 'value' : 'visits',
		),
		budget,
	);
}
