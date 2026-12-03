import { describe, expect, it } from 'vitest';
import {
	bfs,
	connectedComponents,
	createBoardGraph,
	isConnected,
	longestTrail,
	shortestPath,
	weightedShortestPath,
} from './graph.js';

describe('@bame/board/graph (DOM-free territory & route graph)', () => {
	it('runs cleanly without DOM globals', () => {
		expect(typeof document).toBe('undefined');
		expect(typeof window).toBe('undefined');
	});

	it('supports Risk-style territory adjacency, fortification BFS, and continent components', () => {
		interface Territory {
			continent: string;
			owner: string;
		}
		const graph = createBoardGraph<Territory>({
			nodes: [
				{ id: 'alaska', data: { continent: 'na', owner: 'p1' } },
				{ id: 'alberta', data: { continent: 'na', owner: 'p1' } },
				{ id: 'ontario', data: { continent: 'na', owner: 'p2' } },
				{ id: 'greenland', data: { continent: 'na', owner: 'p1' } },
				{ id: 'iceland', data: { continent: 'eu', owner: 'p1' } },
				{ id: 'kamchatka', data: { continent: 'as', owner: 'p2' } },
			],
			edges: [
				{ from: 'alaska', to: 'alberta' },
				{ from: 'alberta', to: 'ontario' },
				{ from: 'ontario', to: 'greenland' },
				{ from: 'greenland', to: 'iceland' },
				{ from: 'alaska', to: 'kamchatka' },
			],
		});

		expect(graph.areAdjacent('alaska', 'alberta')).toBe(true);
		expect(graph.areAdjacent('alaska', 'greenland')).toBe(false);
		expect(graph.neighbors('alberta').sort()).toEqual(['alaska', 'ontario']);

		// Player 1 cannot fortify from alaska to greenland through p2-owned ontario
		const p1Filter = {
			node: (_id: string, data: Territory | undefined) => data?.owner === 'p1',
		};
		expect(isConnected(graph, 'alaska', 'alberta', p1Filter)).toBe(true);
		expect(isConnected(graph, 'alaska', 'greenland', p1Filter)).toBe(false);
		expect(isConnected(graph, 'greenland', 'iceland', p1Filter)).toBe(true);

		expect(connectedComponents(graph, p1Filter)).toEqual([
			['alaska', 'alberta'],
			['greenland', 'iceland'],
		]);

		// Subgraph of North America continent
		const northAmerica = graph.subgraph({
			node: (_id, data) => data?.continent === 'na',
		});
		expect(northAmerica.nodes().sort()).toEqual([
			'alaska',
			'alberta',
			'greenland',
			'ontario',
		]);
		expect(shortestPath(northAmerica, 'alaska', 'greenland')).toEqual({
			nodes: ['alaska', 'alberta', 'ontario', 'greenland'],
			edges: ['alaska--alberta', 'alberta--ontario', 'ontario--greenland'],
			distance: 3,
		});
	});

	it('supports Brass-style parallel routes, edge-ownership filtering, and weighted shortest paths', () => {
		interface Link {
			era: 'canal' | 'rail';
			owner: string | null;
			cost: number;
		}
		const graph = createBoardGraph<unknown, Link>({
			nodes: ['birmingham', 'coventry', 'dudley', 'wolverhampton', 'port'],
			edges: [
				{
					id: 'birm-cov-canal',
					from: 'birmingham',
					to: 'coventry',
					weight: 3,
					data: { era: 'canal', owner: 'alice', cost: 3 },
				},
				{
					id: 'birm-cov-rail',
					from: 'birmingham',
					to: 'coventry',
					weight: 5,
					data: { era: 'rail', owner: 'bob', cost: 5 },
				},
				{
					id: 'birm-dud-canal',
					from: 'birmingham',
					to: 'dudley',
					weight: 2,
					data: { era: 'canal', owner: 'alice', cost: 2 },
				},
				{
					id: 'dud-wolv-rail',
					from: 'dudley',
					to: 'wolverhampton',
					weight: 2,
					data: { era: 'rail', owner: 'bob', cost: 2 },
				},
				{
					id: 'cov-port-canal',
					from: 'coventry',
					to: 'port',
					weight: 4,
					data: { era: 'canal', owner: null, cost: 4 },
				},
				{
					id: 'wolv-port-rail',
					from: 'wolverhampton',
					to: 'port',
					weight: 1,
					data: { era: 'rail', owner: 'alice', cost: 1 },
				},
			],
		});

		expect(graph.edgesBetween('birmingham', 'coventry')).toHaveLength(2);
		expect(
			graph.edgesBetween('birmingham', 'coventry', {
				edge: (e) => e.data.era === 'rail',
			}),
		).toHaveLength(1);

		// Built network (any owner !== null) connects birmingham -> port via wolverhampton (cost 2+2+1=5)
		const builtFilter = {
			edge: (e: { data: Link }) => e.data.owner !== null,
		};
		expect(isConnected(graph, 'birmingham', 'port', builtFilter)).toBe(true);
		expect(
			weightedShortestPath(graph, 'birmingham', 'port', {
				filter: builtFilter,
			}),
		).toEqual({
			nodes: ['birmingham', 'dudley', 'wolverhampton', 'port'],
			edges: ['birm-dud-canal', 'dud-wolv-rail', 'wolv-port-rail'],
			distance: 5,
		});

		// Canal-only built routes leave wolverhampton disconnected from birmingham
		const aliceOnly = {
			edge: (e: { data: Link }) => e.data.owner === 'alice',
		};
		expect(isConnected(graph, 'birmingham', 'port', aliceOnly)).toBe(false);
		expect(connectedComponents(graph, aliceOnly)).toEqual([
			['birmingham', 'coventry', 'dudley'],
			['port', 'wolverhampton'],
		]);
	});

	it('handles directed edges, multi-source BFS, maxDepth, and isolated nodes', () => {
		const graph = createBoardGraph({
			nodes: ['a', 'b', 'c', 'd', 'isolated'],
			edges: [
				{ from: 'a', to: 'b', directed: true },
				{ from: 'b', to: 'c', directed: true },
				{ from: 'c', to: 'd', directed: true },
			],
		});

		expect(graph.neighbors('a')).toEqual(['b']);
		expect(graph.neighbors('b')).toEqual(['c']);
		expect(isConnected(graph, 'a', 'd')).toBe(true);
		expect(isConnected(graph, 'd', 'a')).toBe(false);

		const bounded = bfs(graph, ['a'], { maxDepth: 2 });
		expect(bounded.visited).toEqual(['a', 'b', 'c']);
		expect(bounded.distance).toEqual({ a: 0, b: 1, c: 2 });

		expect(connectedComponents(graph)).toEqual([
			['a', 'b', 'c', 'd'],
			['isolated'],
		]);
	});

	it('computes longest simple-edge trail with cycles and rival blocking vertices', () => {
		// Cycle of 4 edges + branch: v1-v2-v3-v4-v1 plus v3-v5
		const graph = createBoardGraph<unknown, { owner: string }>({
			edges: [
				{ id: 'e1', from: 'v1', to: 'v2', data: { owner: 'p1' } },
				{ id: 'e2', from: 'v2', to: 'v3', data: { owner: 'p1' } },
				{ id: 'e3', from: 'v3', to: 'v4', data: { owner: 'p1' } },
				{ id: 'e4', from: 'v4', to: 'v1', data: { owner: 'p1' } },
				{ id: 'e5', from: 'v3', to: 'v5', data: { owner: 'p1' } },
				{ id: 'e6', from: 'v5', to: 'v6', data: { owner: 'p2' } },
			],
		});

		// Unblocked p1 can use all 5 edges (v5 -> v3 -> v4 -> v1 -> v2 -> v3)
		expect(
			longestTrail(graph, {
				edgeFilter: (e) => e.data.owner === 'p1',
			}),
		).toBe(5);

		// Rival settlement at v3 prevents continuing from the 4-edge loop into v5 (max becomes 4)
		expect(
			longestTrail(graph, {
				edgeFilter: (e) => e.data.owner === 'p1',
				canPassThrough: (nodeId) => nodeId !== 'v3',
			}),
		).toBe(4);

		// On a branched tree (without cycle edge e4), blocking v3 splits into branches of max length 2
		const tree = graph.subgraph({ edge: (e) => e.id !== 'e4' });
		expect(
			longestTrail(tree, {
				edgeFilter: (e) => e.data.owner === 'p1',
				canPassThrough: (nodeId) => nodeId !== 'v3',
			}),
		).toBe(2);
	});
});
