import { describe, expect, it } from 'vitest';
import {
	buildHexTopology,
	cornerOf,
	createHexTopologyCache,
	edgeKey,
	getHexTopology,
	HEX_DIRS,
	hexBounds,
	hexCenter,
	hexCorners,
	hexDistance,
	hexId,
	hexRing,
	hexRound,
	hexSpiral,
	neighbor,
	neighbors,
	onBoardNeighbors,
	parseHex,
	pixelToHex,
	toAxial,
	vertexKey,
} from './hex.js';

describe('@bame/board/hex (DOM-free axial hex & topology)', () => {
	it('runs cleanly without DOM globals', () => {
		expect(typeof document).toBe('undefined');
		expect(typeof window).toBe('undefined');
	});

	it('accepts both AxialCoord objects and string HexIds for neighbors, distances, rings, and spirals', () => {
		expect(hexId(-0, 0)).toBe('0,0');
		expect(hexId({ q: -0, r: 2 })).toBe('0,2');
		expect(parseHex('2,-3')).toEqual([2, -3]);
		expect(toAxial('2,-3')).toEqual({ q: 2, r: -3 });
		expect(toAxial({ q: -0, r: 3 })).toEqual({ q: 0, r: 3 });
		expect(() => parseHex('bad')).toThrow();
		expect(() => parseHex('1,abc')).toThrow();
		expect(() => parseHex('1,2,3')).toThrow();

		expect(HEX_DIRS).toHaveLength(6);
		expect(neighbor('0,0', 0)).toBe('1,0');
		expect(neighbor({ q: 0, r: 0 }, 0)).toEqual({ q: 1, r: 0 });
		expect(neighbor({ q: 0, r: 0 }, -1)).toEqual({ q: 1, r: -1 });
		expect(neighbors('0,0')).toEqual([
			'1,0',
			'0,1',
			'-1,1',
			'-1,0',
			'0,-1',
			'1,-1',
		]);
		expect(neighbors({ q: 0, r: 0 })).toEqual([
			{ q: 1, r: 0 },
			{ q: 0, r: 1 },
			{ q: -1, r: 1 },
			{ q: -1, r: 0 },
			{ q: 0, r: -1 },
			{ q: 1, r: -1 },
		]);

		expect(hexDistance('0,0', '2,-1')).toBe(2);
		expect(hexDistance({ q: -1, r: 2 }, { q: 2, r: -1 })).toBe(3);

		expect(hexRing('0,0', 0)).toEqual(['0,0']);
		expect(hexRing({ q: 0, r: 0 }, 0)).toEqual([{ q: 0, r: 0 }]);
		expect(hexRing({ q: 0, r: 0 }, 1)).toHaveLength(6);
		expect(hexSpiral('0,0', 2)).toHaveLength(19);
		expect(hexSpiral({ q: 0, r: 0 }, 2)).toHaveLength(19);
	});

	it('supports tile-only onBoardNeighbors and hexBounds for ViewportController', () => {
		const tiles = [
			{ q: 0, r: 0 },
			{ q: 1, r: 0 },
			{ q: 0, r: 1 },
		];
		expect(onBoardNeighbors({ q: 0, r: 0 }, tiles)).toEqual([
			{ q: 1, r: 0 },
			{ q: 0, r: 1 },
		]);
		expect(onBoardNeighbors('1,0', new Set(['0,0', '1,0', '0,1']))).toEqual([
			'0,1',
			'0,0',
		]);

		const bounds = hexBounds(tiles, {
			orientation: 'pointy',
			size: 10,
			padding: 5,
		});
		expect(bounds.x).toBeLessThan(0);
		expect(bounds.y).toBeLessThan(0);
		expect(bounds.width).toBeGreaterThan(30);
		expect(bounds.height).toBeGreaterThan(35);
		expect(hexBounds([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
	});

	it('computes pointy-top and flat-top centers, corners, and pixelToHex round-trips', () => {
		expect(hexCenter({ q: 0, r: 0 })).toEqual({ x: 0, y: 0 });
		expect(hexCenter({ q: 1, r: 0 }).x).toBeCloseTo(Math.sqrt(3));
		expect(hexCenter('0,1').y).toBeCloseTo(1.5);

		const flatOpts = { orientation: 'flat' as const, size: 20 };
		expect(hexCenter({ q: 1, r: 0 }, flatOpts).x).toBeCloseTo(30);
		expect(hexCenter({ q: 1, r: 0 }, flatOpts).y).toBeCloseTo(
			10 * Math.sqrt(3),
		);

		for (const options of [
			{ orientation: 'pointy' as const, size: 1 },
			{ orientation: 'pointy' as const, size: 32 },
			{ orientation: 'flat' as const, size: 1 },
			{ orientation: 'flat' as const, size: 24 },
		]) {
			for (const coord of hexSpiral({ q: 0, r: 0 }, 2)) {
				const center = hexCenter(coord, options);
				expect(pixelToHex(center, options)).toEqual(coord);
				const nudged = pixelToHex(
					{
						x: center.x + options.size * 0.2,
						y: center.y - options.size * 0.15,
					},
					options,
				);
				expect(nudged).toEqual(coord);
			}
		}

		expect(hexRound(0.9, -0.1)).toEqual({ q: 1, r: 0 });
		expect(hexCorners({ q: 0, r: 0 })).toHaveLength(6);
		expect(
			cornerOf({ q: 0, r: 0 }, 0, { orientation: 'flat', size: 10 }).x,
		).toBeCloseTo(5);
	});

	it('aligns shared vertex and edge keys across touching hexes in both orientations', () => {
		for (const orientation of ['pointy', 'flat'] as const) {
			const opts = { orientation, size: 10 };
			const c0 = cornerOf({ q: 0, r: 0 }, 0, opts);
			const c1 = cornerOf({ q: 1, r: 0 }, 2, opts);
			const c2 = cornerOf({ q: 0, r: 1 }, 4, opts);
			expect(c0.x).toBeCloseTo(c1.x);
			expect(c0.y).toBeCloseTo(c1.y);
			expect(c0.x).toBeCloseTo(c2.x);
			expect(c0.y).toBeCloseTo(c2.y);

			expect(vertexKey({ q: 0, r: 0 }, 0)).toBe(vertexKey('1,0', 2));
			expect(vertexKey({ q: 0, r: 0 }, 0)).toBe(vertexKey({ q: 0, r: 1 }, 4));
			expect(edgeKey({ q: 0, r: 0 }, 0)).toBe(edgeKey('1,0', 3));
		}
	});

	it('builds stateless topology and supports isolated bounded LRU caches safely', () => {
		const hexCoords = hexSpiral({ q: 0, r: 0 }, 2);
		const topo = buildHexTopology(hexCoords);

		expect(topo.hexes).toHaveLength(19);
		expect(Object.keys(topo.vertices)).toHaveLength(54);
		expect(Object.keys(topo.edges)).toHaveLength(72);

		const interiorEdges = Object.values(topo.edges).filter(
			(e) => e.hexes.length === 2,
		);
		const coastalEdges = Object.values(topo.edges).filter(
			(e) => e.hexes.length === 1,
		);
		expect(interiorEdges).toHaveLength(42);
		expect(coastalEdges).toHaveLength(30);

		const cache = createHexTopologyCache(2);
		const boardA = ['0,0', '1,0'];
		const boardB = ['0,0', '0,1'];
		const boardC = ['0,0', '-1,1'];

		const cachedA = cache.get(boardA);
		expect(cache.get(['0,0', '1,0'])).toBe(cachedA);
		cache.get(boardB);
		cache.get(boardC);
		expect(cache.size).toBe(2);

		// In-place array mutation invalidates WeakMap fast path safely
		const mutable = ['0,0', '1,0'];
		const t1 = getHexTopology(mutable);
		mutable[1] = '0,1';
		const t2 = getHexTopology(mutable);
		expect(t1.hexes).toEqual(['0,0', '1,0']);
		expect(t2.hexes).toEqual(['0,0', '0,1']);
		expect(t2).not.toBe(t1);
	});
});
