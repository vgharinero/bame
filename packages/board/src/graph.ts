/**
 * 100% DOM-free territory and route graph primitives for board games
 * (territory adjacency, regions, and route networks over nodes and edges).
 */

export interface GraphNodeInput<TNode = unknown> {
	id: string;
	data?: TNode;
}

export interface GraphEdgeInput<TEdge = unknown> {
	id?: string;
	from: string;
	to: string;
	directed?: boolean;
	weight?: number;
	data?: TEdge;
}

export interface GraphEdge<TEdge = unknown> {
	id: string;
	from: string;
	to: string;
	directed: boolean;
	weight: number;
	data: TEdge;
}

export interface GraphFilter<TNode = unknown, TEdge = unknown> {
	/** Return `false` to exclude a node and any edge touching it. */
	node?: (nodeId: string, data: TNode | undefined) => boolean;
	/** Return `false` to exclude an edge. */
	edge?: (edge: GraphEdge<TEdge>) => boolean;
}

export interface BoardGraphInput<TNode = unknown, TEdge = unknown> {
	nodes?: ReadonlyArray<string | GraphNodeInput<TNode>>;
	edges: ReadonlyArray<GraphEdgeInput<TEdge>>;
}

export interface BfsOptions<TNode = unknown, TEdge = unknown> {
	filter?: GraphFilter<TNode, TEdge>;
	maxDepth?: number;
	target?: string | ((nodeId: string, data: TNode | undefined) => boolean);
}

export interface BfsResult {
	visited: string[];
	parent: Record<string, string | null>;
	parentEdge: Record<string, string | null>;
	distance: Record<string, number>;
	reachedTarget: string | null;
}

export interface PathResult {
	nodes: string[];
	edges: string[];
	distance: number;
}

export interface WeightedPathOptions<TNode = unknown, TEdge = unknown> {
	filter?: GraphFilter<TNode, TEdge>;
	/** Override edge traversal cost (defaults to `edge.weight`). */
	weight?: (edge: GraphEdge<TEdge>) => number;
}

export interface LongestTrailOptions<TNode = unknown, TEdge = unknown> {
	edgeFilter?: (edge: GraphEdge<TEdge>) => boolean;
	nodeFilter?: (nodeId: string, data: TNode | undefined) => boolean;
	/** Return `false` if a trail may enter `nodeId` as an endpoint but cannot continue through it. */
	canPassThrough?: (nodeId: string, data: TNode | undefined) => boolean;
	/**
	 * Return `false` to forbid continuing from edge `from` onto edge `to` at
	 * `nodeId` (e.g. a trail may only change edge type at certain nodes).
	 */
	canContinue?: (
		nodeId: string,
		from: GraphEdge<TEdge>,
		to: GraphEdge<TEdge>,
	) => boolean;
	startNodes?: readonly string[];
}

function edgeEndpoint(edge: GraphEdge<unknown>, fromNode: string): string {
	return edge.from === fromNode ? edge.to : edge.from;
}

/** Immutable graph container with adjacency queries and subgraph filtering. */
export class BoardGraph<TNode = unknown, TEdge = unknown> {
	private nodeMap = new Map<string, TNode | undefined>();
	private edgeMap = new Map<string, GraphEdge<TEdge>>();
	private edgeList: GraphEdge<TEdge>[] = [];
	private outgoing = new Map<string, GraphEdge<TEdge>[]>();
	private touching = new Map<string, GraphEdge<TEdge>[]>();

	constructor(input: BoardGraphInput<TNode, TEdge>) {
		if (input.nodes) {
			for (const entry of input.nodes) {
				if (typeof entry === 'string') {
					if (!this.nodeMap.has(entry)) this.nodeMap.set(entry, undefined);
				} else {
					this.nodeMap.set(entry.id, entry.data);
				}
			}
		}

		for (let i = 0; i < input.edges.length; i++) {
			const raw = input.edges[i];
			if (!this.nodeMap.has(raw.from)) this.nodeMap.set(raw.from, undefined);
			if (!this.nodeMap.has(raw.to)) this.nodeMap.set(raw.to, undefined);

			const directed = raw.directed ?? false;
			const weight = raw.weight ?? 1;
			if (!Number.isFinite(weight) || weight < 0) {
				throw new Error(`Invalid edge weight: ${weight}`);
			}

			let id =
				raw.id ??
				(directed ? `${raw.from}->${raw.to}` : `${raw.from}--${raw.to}`);
			if (this.edgeMap.has(id)) {
				let suffix = 1;
				while (this.edgeMap.has(`${id}#${suffix}`)) suffix++;
				id = `${id}#${suffix}`;
			}

			const edge: GraphEdge<TEdge> = {
				id,
				from: raw.from,
				to: raw.to,
				directed,
				weight,
				data: raw.data as TEdge,
			};

			this.edgeMap.set(id, edge);
			this.edgeList.push(edge);

			this.pushEdge(this.outgoing, edge.from, edge);
			this.pushEdge(this.touching, edge.from, edge);
			if (edge.to !== edge.from) {
				this.pushEdge(this.touching, edge.to, edge);
				if (!directed) {
					this.pushEdge(this.outgoing, edge.to, edge);
				}
			}
		}
	}

	private pushEdge(
		map: Map<string, GraphEdge<TEdge>[]>,
		nodeId: string,
		edge: GraphEdge<TEdge>,
	) {
		const list = map.get(nodeId);
		if (list) list.push(edge);
		else map.set(nodeId, [edge]);
	}

	nodes(): string[] {
		return [...this.nodeMap.keys()];
	}

	hasNode(id: string): boolean {
		return this.nodeMap.has(id);
	}

	getNode(id: string): TNode | undefined {
		return this.nodeMap.get(id);
	}

	edges(): GraphEdge<TEdge>[] {
		return [...this.edgeList];
	}

	getEdge(id: string): GraphEdge<TEdge> | undefined {
		return this.edgeMap.get(id);
	}

	isNodeAllowed(nodeId: string, filter?: GraphFilter<TNode, TEdge>): boolean {
		if (!this.nodeMap.has(nodeId)) return false;
		if (!filter?.node) return true;
		return filter.node(nodeId, this.nodeMap.get(nodeId));
	}

	isEdgeAllowed(
		edge: GraphEdge<TEdge>,
		filter?: GraphFilter<TNode, TEdge>,
	): boolean {
		if (!this.isNodeAllowed(edge.from, filter)) return false;
		if (!this.isNodeAllowed(edge.to, filter)) return false;
		if (!filter?.edge) return true;
		return filter.edge(edge);
	}

	/** Edges traversable starting from `nodeId` (respecting directionality and optional filter). */
	incidentEdges(
		nodeId: string,
		filter?: GraphFilter<TNode, TEdge>,
	): GraphEdge<TEdge>[] {
		return this.allowedEdges(this.outgoing, nodeId, filter);
	}

	/** All edges touching `nodeId` regardless of direction (useful for weak connectivity). */
	touchingEdges(
		nodeId: string,
		filter?: GraphFilter<TNode, TEdge>,
	): GraphEdge<TEdge>[] {
		return this.allowedEdges(this.touching, nodeId, filter);
	}

	private allowedEdges(
		index: Map<string, GraphEdge<TEdge>[]>,
		nodeId: string,
		filter?: GraphFilter<TNode, TEdge>,
	): GraphEdge<TEdge>[] {
		if (!this.isNodeAllowed(nodeId, filter)) return [];
		const list = index.get(nodeId) ?? [];
		return filter
			? list.filter((edge) => this.isEdgeAllowed(edge, filter))
			: [...list];
	}

	neighbors(nodeId: string, filter?: GraphFilter<TNode, TEdge>): string[] {
		const seen = new Set<string>();
		const result: string[] = [];
		for (const edge of this.incidentEdges(nodeId, filter)) {
			const next = edgeEndpoint(edge, nodeId);
			if (!seen.has(next)) {
				seen.add(next);
				result.push(next);
			}
		}
		return result;
	}

	edgesBetween(
		a: string,
		b: string,
		filter?: GraphFilter<TNode, TEdge>,
	): GraphEdge<TEdge>[] {
		return this.incidentEdges(a, filter).filter(
			(edge) => edgeEndpoint(edge, a) === b,
		);
	}

	areAdjacent(
		a: string,
		b: string,
		filter?: GraphFilter<TNode, TEdge>,
	): boolean {
		return this.edgesBetween(a, b, filter).length > 0;
	}

	subgraph(filter: GraphFilter<TNode, TEdge>): BoardGraph<TNode, TEdge> {
		const nodes: GraphNodeInput<TNode>[] = [];
		for (const [id, data] of this.nodeMap) {
			if (this.isNodeAllowed(id, filter)) {
				nodes.push({ id, data });
			}
		}
		const edges = this.edgeList.filter((edge) =>
			this.isEdgeAllowed(edge, filter),
		);
		return new BoardGraph({ nodes, edges });
	}
}

export function createBoardGraph<TNode = unknown, TEdge = unknown>(
	input: BoardGraphInput<TNode, TEdge>,
): BoardGraph<TNode, TEdge> {
	return new BoardGraph(input);
}

/** Breadth-first traversal from one or more start nodes. */
export function bfs<TNode, TEdge>(
	graph: BoardGraph<TNode, TEdge>,
	start: string | readonly string[],
	options?: BfsOptions<TNode, TEdge>,
): BfsResult {
	const filter = options?.filter;
	const maxDepth = options?.maxDepth ?? Infinity;
	const targetFn =
		typeof options?.target === 'string'
			? (id: string) => id === options.target
			: options?.target;

	const visited: string[] = [];
	const parent: Record<string, string | null> = Object.create(null);
	const parentEdge: Record<string, string | null> = Object.create(null);
	const distance: Record<string, number> = Object.create(null);
	const seen = new Set<string>();
	const queue: string[] = [];

	const starts = Array.isArray(start) ? start : [start];
	for (const id of starts) {
		if (seen.has(id) || !graph.isNodeAllowed(id, filter)) continue;
		seen.add(id);
		parent[id] = null;
		parentEdge[id] = null;
		distance[id] = 0;
		queue.push(id);
	}

	let reachedTarget: string | null = null;
	let head = 0;
	while (head < queue.length) {
		const current = queue[head++];
		visited.push(current);
		if (targetFn?.(current, graph.getNode(current))) {
			reachedTarget = current;
			break;
		}
		const depth = distance[current];
		if (depth >= maxDepth) continue;

		for (const edge of graph.incidentEdges(current, filter)) {
			const next = edgeEndpoint(edge, current);
			if (seen.has(next)) continue;
			seen.add(next);
			parent[next] = current;
			parentEdge[next] = edge.id;
			distance[next] = depth + 1;
			queue.push(next);
		}
	}

	return { visited, parent, parentEdge, distance, reachedTarget };
}

function reconstructPath(
	to: string,
	parent: Record<string, string | null>,
	parentEdge: Record<string, string | null>,
	distance: number,
): PathResult {
	const nodes: string[] = [];
	const edges: string[] = [];
	let cur: string | null = to;
	while (cur !== null) {
		nodes.push(cur);
		const edgeId = parentEdge[cur];
		if (edgeId) edges.push(edgeId);
		cur = parent[cur] ?? null;
	}
	nodes.reverse();
	edges.reverse();
	return { nodes, edges, distance };
}

/** Unweighted shortest path using BFS (minimum hop count). */
export function shortestPath<TNode, TEdge>(
	graph: BoardGraph<TNode, TEdge>,
	from: string,
	to: string,
	filter?: GraphFilter<TNode, TEdge>,
): PathResult | null {
	if (!graph.isNodeAllowed(from, filter) || !graph.isNodeAllowed(to, filter)) {
		return null;
	}
	if (from === to) {
		return { nodes: [from], edges: [], distance: 0 };
	}
	const result = bfs(graph, from, { filter, target: to });
	if (result.reachedTarget !== to) return null;
	return reconstructPath(
		to,
		result.parent,
		result.parentEdge,
		result.distance[to],
	);
}

/** Binary min-heap of `[priority, node]` pairs for Dijkstra. */
class MinQueue {
	private readonly items: [number, string][] = [];

	push(priority: number, node: string): void {
		const items = this.items;
		items.push([priority, node]);
		let i = items.length - 1;
		while (i > 0) {
			const up = (i - 1) >> 1;
			if (items[up][0] <= items[i][0]) break;
			[items[up], items[i]] = [items[i], items[up]];
			i = up;
		}
	}

	pop(): [number, string] | undefined {
		const items = this.items;
		const top = items[0];
		const last = items.pop();
		if (items.length > 0 && last) {
			items[0] = last;
			let i = 0;
			for (;;) {
				const left = 2 * i + 1;
				const right = left + 1;
				let min = i;
				if (left < items.length && items[left][0] < items[min][0]) min = left;
				if (right < items.length && items[right][0] < items[min][0])
					min = right;
				if (min === i) break;
				[items[min], items[i]] = [items[i], items[min]];
				i = min;
			}
		}
		return top;
	}
}

export interface ShortestDistancesOptions<TNode = unknown, TEdge = unknown>
	extends WeightedPathOptions<TNode, TEdge> {
	/**
	 * Return `false` for nodes a path may reach but not continue through
	 * (e.g. a vertex holding a rival building). Sources always expand.
	 */
	canPassThrough?: (nodeId: string, data: TNode | undefined) => boolean;
	/** Stop as soon as this node is settled. */
	target?: string;
}

export interface ShortestDistancesResult {
	/** Cheapest known cost from the nearest source, per reached node. */
	distance: Record<string, number>;
	parent: Record<string, string | null>;
	parentEdge: Record<string, string | null>;
}

/**
 * Multi-source Dijkstra over non-negative edge costs: cost from the nearest
 * source to every reachable node (e.g. "how many new roads to reach each
 * vertex from my network" with own roads costing `0`).
 */
export function shortestDistances<TNode, TEdge>(
	graph: BoardGraph<TNode, TEdge>,
	sources: Iterable<string>,
	options?: ShortestDistancesOptions<TNode, TEdge>,
): ShortestDistancesResult {
	const filter = options?.filter;
	const distance: Record<string, number> = Object.create(null);
	const parent: Record<string, string | null> = Object.create(null);
	const parentEdge: Record<string, string | null> = Object.create(null);
	const sourceSet = new Set<string>();
	const queue = new MinQueue();
	for (const source of sources) {
		if (!graph.isNodeAllowed(source, filter) || sourceSet.has(source)) continue;
		sourceSet.add(source);
		distance[source] = 0;
		parent[source] = null;
		parentEdge[source] = null;
		queue.push(0, source);
	}
	const settled = new Set<string>();
	for (let entry = queue.pop(); entry; entry = queue.pop()) {
		const [cost, node] = entry;
		// Lazy deletion: skip stale queue entries.
		if (settled.has(node) || cost > distance[node]) continue;
		settled.add(node);
		if (node === options?.target) break;
		if (
			!sourceSet.has(node) &&
			options?.canPassThrough &&
			!options.canPassThrough(node, graph.getNode(node))
		)
			continue;
		for (const edge of graph.incidentEdges(node, filter)) {
			const next = edgeEndpoint(edge, node);
			if (settled.has(next)) continue;
			const step = options?.weight ? options.weight(edge) : edge.weight;
			if (!Number.isFinite(step) || step < 0)
				throw new Error(`Invalid traversal cost: ${step}`);
			if (cost + step < (distance[next] ?? Infinity)) {
				distance[next] = cost + step;
				parent[next] = node;
				parentEdge[next] = edge.id;
				queue.push(cost + step, next);
			}
		}
	}
	return { distance, parent, parentEdge };
}

/** Non-negative weighted shortest path using Dijkstra's algorithm. */
export function weightedShortestPath<TNode, TEdge>(
	graph: BoardGraph<TNode, TEdge>,
	from: string,
	to: string,
	options?: WeightedPathOptions<TNode, TEdge>,
): PathResult | null {
	if (!graph.isNodeAllowed(to, options?.filter)) return null;
	const result = shortestDistances(graph, [from], { ...options, target: to });
	const distance = result.distance[to];
	return distance === undefined
		? null
		: reconstructPath(to, result.parent, result.parentEdge, distance);
}

export function isConnected<TNode, TEdge>(
	graph: BoardGraph<TNode, TEdge>,
	from: string,
	to: string,
	filter?: GraphFilter<TNode, TEdge>,
): boolean {
	return shortestPath(graph, from, to, filter) !== null;
}

/**
 * Partition allowed nodes into connected components (weakly connected when
 * directed edges exist). Nodes and components are sorted deterministically.
 */
export function connectedComponents<TNode, TEdge>(
	graph: BoardGraph<TNode, TEdge>,
	filter?: GraphFilter<TNode, TEdge>,
): string[][] {
	const visited = new Set<string>();
	const components: string[][] = [];
	const allNodes = graph
		.nodes()
		.filter((id) => graph.isNodeAllowed(id, filter))
		.sort();

	for (const start of allNodes) {
		if (visited.has(start)) continue;
		const component: string[] = [];
		const queue = [start];
		visited.add(start);
		let head = 0;
		while (head < queue.length) {
			const current = queue[head++];
			component.push(current);
			for (const edge of graph.touchingEdges(current, filter)) {
				const next = edgeEndpoint(edge, current);
				if (!visited.has(next)) {
					visited.add(next);
					queue.push(next);
				}
			}
		}
		component.sort();
		components.push(component);
	}

	return components;
}

/**
 * Compute the longest simple-edge trail length (each edge used at most once),
 * stopping continuation through nodes where `canPassThrough(nodeId, data)`
 * returns `false` and transitions where `canContinue` returns `false`.
 */
export function longestTrail<TNode, TEdge>(
	graph: BoardGraph<TNode, TEdge>,
	options?: LongestTrailOptions<TNode, TEdge>,
): number {
	const filter: GraphFilter<TNode, TEdge> = {
		node: options?.nodeFilter,
		edge: options?.edgeFilter,
	};
	const totalAllowedEdges = graph
		.edges()
		.filter((edge) => graph.isEdgeAllowed(edge, filter)).length;
	if (totalAllowedEdges === 0) return 0;

	const starts = options?.startNodes
		? options.startNodes.filter((id) => graph.isNodeAllowed(id, filter))
		: graph.nodes().filter((id) => graph.isNodeAllowed(id, filter));

	const used = new Set<string>();

	const walk = (nodeId: string, arrivedVia?: GraphEdge<TEdge>): number => {
		let best = 0;
		for (const edge of graph.incidentEdges(nodeId, filter)) {
			if (used.has(edge.id)) continue;
			if (
				arrivedVia &&
				options?.canContinue &&
				!options.canContinue(nodeId, arrivedVia, edge)
			)
				continue;
			const next = edgeEndpoint(edge, nodeId);
			used.add(edge.id);
			const canContinue = options?.canPassThrough
				? options.canPassThrough(next, graph.getNode(next))
				: true;
			best = Math.max(best, 1 + (canContinue ? walk(next, edge) : 0));
			used.delete(edge.id);
			if (best === totalAllowedEdges - used.size) break;
		}
		return best;
	};

	let longest = 0;
	for (const start of starts) {
		longest = Math.max(longest, walk(start));
		if (longest === totalAllowedEdges) break;
	}
	return longest;
}
