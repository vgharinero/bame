import type { MapBounds } from './camera.js';

/**
 * 100% DOM-free axial hex-grid math, bounds calculation, tile-neighbor queries,
 * and optional vertex/edge topology builder.
 *
 * Accepts both `{ q, r }` `AxialCoord` objects (zero string allocation) and
 * `'q,r'` `HexId` strings. Supports both pointy-top and flat-top orientations.
 *
 * Neighbor `k` sits at:
 * - pointy-top: `60 * k` degrees (E, SE, SW, W, NW, NE; y points down)
 * - flat-top:   `30 + 60 * k` degrees (SE, S, SW, NW, N, NE; y points down)
 *
 * Corner `k` always sits between neighbor `k` and neighbor `k + 1`:
 * - pointy-top: `30 + 60 * k` degrees
 * - flat-top:   `60 + 60 * k` degrees
 */

export type HexId = string;
export type VertexId = string;
export type EdgeId = string;
export type HexOrientation = 'pointy' | 'flat';

export interface AxialCoord {
	q: number;
	r: number;
}

export type HexCoord = AxialCoord | HexId;

export type HexBoardInput =
	| Readonly<Record<HexId, unknown>>
	| ReadonlySet<HexId>
	| readonly HexCoord[];

export interface HexPoint {
	x: number;
	y: number;
}

export interface HexOptions {
	orientation?: HexOrientation;
	/** Hex circumradius in world units (defaults to `1`). */
	size?: number;
}

export interface HexBoundsOptions extends HexOptions {
	/** Uniform world-unit margin added around all four sides (defaults to `0`). */
	padding?: number;
}

export interface VertexInfo {
	id: VertexId;
	x: number;
	y: number;
	/** On-board hexes touching this vertex. */
	hexes: HexId[];
	/** On-board edges incident to this vertex. */
	edges: EdgeId[];
	/** Vertices one edge away. */
	neighbors: VertexId[];
}

export interface EdgeInfo {
	id: EdgeId;
	vertices: [VertexId, VertexId];
	/** Touching on-board hexes (`1` = perimeter, `2` = interior). */
	hexes: HexId[];
	/** Edge midpoint in world units. */
	x: number;
	y: number;
	/** Edge angle in degrees along `vertices[0] -> vertices[1]`. */
	angle: number;
}

export interface HexTopology {
	hexes: HexId[];
	vertices: Record<VertexId, VertexInfo>;
	edges: Record<EdgeId, EdgeInfo>;
	hexVertices: Record<HexId, VertexId[]>;
	hexEdges: Record<HexId, EdgeId[]>;
}

export interface HexTopologyCache {
	readonly size: number;
	get(hexes: HexBoardInput, options?: HexOptions): HexTopology;
	clear(): void;
}

export const HEX_DIRS: readonly (readonly [number, number])[] = [
	[1, 0],
	[0, 1],
	[-1, 1],
	[-1, 0],
	[0, -1],
	[1, -1],
];

const SQRT3 = Math.sqrt(3);

function normalizeZero(value: number): number {
	return value === 0 ? 0 : value;
}

function wrapDir(index: number): number {
	return ((index % 6) + 6) % 6;
}

function resolveOptions(options?: HexOptions): {
	orientation: HexOrientation;
	size: number;
} {
	const orientation = options?.orientation ?? 'pointy';
	const size = options?.size ?? 1;
	if (!Number.isFinite(size) || size <= 0) {
		throw new Error(`Invalid hex size: ${size}`);
	}
	return { orientation, size };
}

export function hexId(q: number, r: number): HexId;
export function hexId(coord: AxialCoord): HexId;
export function hexId(qOrCoord: number | AxialCoord, r?: number): HexId {
	if (typeof qOrCoord === 'object') {
		return `${normalizeZero(qOrCoord.q)},${normalizeZero(qOrCoord.r)}`;
	}
	return `${normalizeZero(qOrCoord)},${normalizeZero(r ?? 0)}`;
}

export function parseHex(id: HexId): [number, number] {
	const comma = id.indexOf(',');
	if (comma === -1 || id.indexOf(',', comma + 1) !== -1) {
		throw new Error(`Invalid hex coordinate: "${id}"`);
	}
	const q = Number(id.slice(0, comma));
	const r = Number(id.slice(comma + 1));
	if (!Number.isFinite(q) || !Number.isFinite(r)) {
		throw new Error(`Invalid hex coordinate: "${id}"`);
	}
	return [normalizeZero(q), normalizeZero(r)];
}

export function toAxial(coord: HexCoord): AxialCoord {
	if (typeof coord === 'string') {
		const [q, r] = parseHex(coord);
		return { q, r };
	}
	return { q: normalizeZero(coord.q), r: normalizeZero(coord.r) };
}

function extractEntries(
	board: HexBoardInput,
): Array<{ id: HexId; q: number; r: number }> {
	const seen = new Set<HexId>();
	const entries: Array<{ id: HexId; q: number; r: number }> = [];
	const push = (id: HexId, q: number, r: number) => {
		if (seen.has(id)) return;
		seen.add(id);
		entries.push({ id, q, r });
	};
	if (board instanceof Set) {
		for (const id of board) {
			const [q, r] = parseHex(id);
			push(hexId(q, r), q, r);
		}
	} else if (Array.isArray(board)) {
		for (const item of board) {
			const { q, r } = toAxial(item);
			push(hexId(q, r), q, r);
		}
	} else {
		for (const id of Object.keys(board)) {
			const [q, r] = parseHex(id);
			push(hexId(q, r), q, r);
		}
	}
	entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return entries;
}

function extractIdSet(board: HexBoardInput): Set<HexId> {
	if (board instanceof Set) return new Set(board);
	if (Array.isArray(board)) {
		return new Set(
			board.map((item) => (typeof item === 'string' ? item : hexId(item))),
		);
	}
	return new Set(Object.keys(board));
}

export function neighbor(id: HexId, direction: number): HexId;
export function neighbor(coord: AxialCoord, direction: number): AxialCoord;
export function neighbor(coord: HexCoord, direction: number): HexCoord;
export function neighbor(coord: HexCoord, direction: number): HexCoord {
	const [dq, dr] = HEX_DIRS[wrapDir(direction)];
	if (typeof coord === 'string') {
		const [q, r] = parseHex(coord);
		return hexId(q + dq, r + dr);
	}
	return {
		q: normalizeZero(coord.q + dq),
		r: normalizeZero(coord.r + dr),
	};
}

export function neighbors(id: HexId): HexId[];
export function neighbors(coord: AxialCoord): AxialCoord[];
export function neighbors(coord: HexCoord): HexCoord[];
export function neighbors(coord: HexCoord): HexCoord[] {
	if (typeof coord === 'string') {
		const [q, r] = parseHex(coord);
		return HEX_DIRS.map(([dq, dr]) => hexId(q + dq, r + dr));
	}
	return HEX_DIRS.map(([dq, dr]) => ({
		q: normalizeZero(coord.q + dq),
		r: normalizeZero(coord.r + dr),
	}));
}

/** Return only the adjacent hexes that exist inside `board` (tile-only grids). */
export function onBoardNeighbors(id: HexId, board: HexBoardInput): HexId[];
export function onBoardNeighbors(
	coord: AxialCoord,
	board: HexBoardInput,
): AxialCoord[];
export function onBoardNeighbors(
	coord: HexCoord,
	board: HexBoardInput,
): HexCoord[] {
	const { q, r } = toAxial(coord);
	const hasHex =
		board instanceof Set
			? (id: HexId) => board.has(id)
			: Array.isArray(board)
				? (() => {
						const set = extractIdSet(board);
						return (id: HexId) => set.has(id);
					})()
				: (id: HexId) =>
						Object.hasOwn(board as Readonly<Record<HexId, unknown>>, id);

	const out: HexCoord[] = [];
	const asString = typeof coord === 'string';
	for (const [dq, dr] of HEX_DIRS) {
		const nq = normalizeZero(q + dq);
		const nr = normalizeZero(r + dr);
		const nid = `${nq},${nr}`;
		if (hasHex(nid)) {
			out.push(asString ? nid : { q: nq, r: nr });
		}
	}
	return out;
}

export function hexDistance(a: HexCoord, b: HexCoord): number {
	const ca = toAxial(a);
	const cb = toAxial(b);
	const dq = ca.q - cb.q;
	const dr = ca.r - cb.r;
	return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

export function hexRing(center: HexId, radius: number): HexId[];
export function hexRing(center: AxialCoord, radius: number): AxialCoord[];
export function hexRing(center: HexCoord, radius: number): HexCoord[];
export function hexRing(center: HexCoord, radius: number): HexCoord[] {
	if (!Number.isInteger(radius) || radius < 0) {
		throw new Error(`Invalid hex ring radius: ${radius}`);
	}
	const asString = typeof center === 'string';
	const { q: cq, r: cr } = toAxial(center);
	if (radius === 0) {
		return [asString ? hexId(cq, cr) : { q: cq, r: cr }];
	}
	const results: HexCoord[] = [];
	let q = cq + HEX_DIRS[4][0] * radius;
	let r = cr + HEX_DIRS[4][1] * radius;
	for (let side = 0; side < 6; side++) {
		const [dq, dr] = HEX_DIRS[side];
		for (let step = 0; step < radius; step++) {
			results.push(
				asString ? hexId(q, r) : { q: normalizeZero(q), r: normalizeZero(r) },
			);
			q += dq;
			r += dr;
		}
	}
	return results;
}

export function hexSpiral(center: HexId, radius: number): HexId[];
export function hexSpiral(center: AxialCoord, radius: number): AxialCoord[];
export function hexSpiral(center: HexCoord, radius: number): HexCoord[] {
	if (!Number.isInteger(radius) || radius < 0) {
		throw new Error(`Invalid hex spiral radius: ${radius}`);
	}
	const results: HexCoord[] = [];
	for (let r = 0; r <= radius; r++) {
		results.push(...hexRing(center, r));
	}
	return results;
}

function centerFromQR(
	q: number,
	r: number,
	orientation: HexOrientation,
	size: number,
): HexPoint {
	if (orientation === 'flat') {
		return {
			x: normalizeZero(size * 1.5 * q),
			y: normalizeZero(size * SQRT3 * (r + q / 2)),
		};
	}
	return {
		x: normalizeZero(size * SQRT3 * (q + r / 2)),
		y: normalizeZero(size * 1.5 * r),
	};
}

/** Pixel center of `coord` in world units (defaults to pointy-top, circumradius `1`). */
export function hexCenter(coord: HexCoord, options?: HexOptions): HexPoint {
	const { q, r } = toAxial(coord);
	const { orientation, size } = resolveOptions(options);
	return centerFromQR(q, r, orientation, size);
}

/** Round fractional axial coordinates to the nearest integer hex cell. */
export function hexRound(q: number, r: number): AxialCoord {
	const s = -q - r;
	let rq = Math.round(q);
	let rr = Math.round(r);
	const rs = Math.round(s);
	const qDiff = Math.abs(rq - q);
	const rDiff = Math.abs(rr - r);
	const sDiff = Math.abs(rs - s);
	if (qDiff > rDiff && qDiff > sDiff) {
		rq = -rr - rs;
	} else if (rDiff > sDiff) {
		rr = -rq - rs;
	}
	return { q: normalizeZero(rq), r: normalizeZero(rr) };
}

/** Convert a world-space point into the nearest axial hex coordinate. */
export function pixelToHex(point: HexPoint, options?: HexOptions): AxialCoord {
	const { orientation, size } = resolveOptions(options);
	if (orientation === 'flat') {
		const q = ((2 / 3) * point.x) / size;
		const r = ((-1 / 3) * point.x + (SQRT3 / 3) * point.y) / size;
		return hexRound(q, r);
	}
	const q = ((SQRT3 / 3) * point.x - (1 / 3) * point.y) / size;
	const r = ((2 / 3) * point.y) / size;
	return hexRound(q, r);
}

function cornerFromQR(
	q: number,
	r: number,
	cornerIndex: number,
	orientation: HexOrientation,
	size: number,
): HexPoint {
	const center = centerFromQR(q, r, orientation, size);
	const k = wrapDir(cornerIndex);
	const baseDeg = orientation === 'flat' ? 60 : 30;
	const angle = ((baseDeg + 60 * k) * Math.PI) / 180;
	return {
		x: normalizeZero(center.x + size * Math.cos(angle)),
		y: normalizeZero(center.y + size * Math.sin(angle)),
	};
}

/** World-space position of corner `cornerIndex` (0..5) of `coord`. */
export function cornerOf(
	coord: HexCoord,
	cornerIndex: number,
	options?: HexOptions,
): HexPoint {
	const { q, r } = toAxial(coord);
	const { orientation, size } = resolveOptions(options);
	return cornerFromQR(q, r, cornerIndex, orientation, size);
}

export function hexCorners(coord: HexCoord, options?: HexOptions): HexPoint[] {
	const { q, r } = toAxial(coord);
	const { orientation, size } = resolveOptions(options);
	return [0, 1, 2, 3, 4, 5].map((k) =>
		cornerFromQR(q, r, k, orientation, size),
	);
}

/**
 * Compute world-space `MapBounds` enclosing all hex corners in `hexes`,
 * suitable for passing straight into `ViewportController` or `CanvasBoardController`.
 */
export function hexBounds(
	hexes: HexBoardInput,
	options?: HexBoundsOptions,
): MapBounds {
	const entries = extractEntries(hexes);
	if (entries.length === 0) {
		return { x: 0, y: 0, width: 0, height: 0 };
	}
	const { orientation, size } = resolveOptions(options);
	const padding = options?.padding ?? 0;

	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;

	for (const { q, r } of entries) {
		for (let k = 0; k < 6; k++) {
			const pt = cornerFromQR(q, r, k, orientation, size);
			if (pt.x < minX) minX = pt.x;
			if (pt.x > maxX) maxX = pt.x;
			if (pt.y < minY) minY = pt.y;
			if (pt.y > maxY) maxY = pt.y;
		}
	}

	return {
		x: minX - padding,
		y: minY - padding,
		width: maxX - minX + padding * 2,
		height: maxY - minY + padding * 2,
	};
}

function vertexKeyFromQR(
	id: HexId,
	q: number,
	r: number,
	cornerIndex: number,
): VertexId {
	const k = wrapDir(cornerIndex);
	const [dq1, dr1] = HEX_DIRS[k];
	const [dq2, dr2] = HEX_DIRS[(k + 1) % 6];
	return [
		id,
		`${normalizeZero(q + dq1)},${normalizeZero(r + dr1)}`,
		`${normalizeZero(q + dq2)},${normalizeZero(r + dr2)}`,
	]
		.sort()
		.join('|');
}

function edgeKeyFromQR(
	id: HexId,
	q: number,
	r: number,
	direction: number,
): EdgeId {
	const [dq, dr] = HEX_DIRS[wrapDir(direction)];
	const neighborId = `${normalizeZero(q + dq)},${normalizeZero(r + dr)}`;
	return id < neighborId ? `${id}|${neighborId}` : `${neighborId}|${id}`;
}

export function vertexKey(coord: HexCoord, cornerIndex: number): VertexId {
	const { q, r } = toAxial(coord);
	return vertexKeyFromQR(hexId(q, r), q, r, cornerIndex);
}

export function edgeKey(coord: HexCoord, direction: number): EdgeId {
	const { q, r } = toAxial(coord);
	return edgeKeyFromQR(hexId(q, r), q, r, direction);
}

/** Pure stateless builder for shared vertex/edge/hex adjacency topology. */
export function buildHexTopology(
	hexes: HexBoardInput,
	options?: HexOptions,
): HexTopology {
	const { orientation, size } = resolveOptions(options);
	const entries = extractEntries(hexes);

	const vertices: Record<VertexId, VertexInfo> = Object.create(null);
	const edges: Record<EdgeId, EdgeInfo> = Object.create(null);
	const hexVertices: Record<HexId, VertexId[]> = Object.create(null);
	const hexEdges: Record<HexId, EdgeId[]> = Object.create(null);
	const ids: HexId[] = [];

	for (const { id, q, r } of entries) {
		ids.push(id);
		const cornerPoints: HexPoint[] = [];
		const cornerIds: VertexId[] = [];
		for (let k = 0; k < 6; k++) {
			cornerPoints.push(cornerFromQR(q, r, k, orientation, size));
			cornerIds.push(vertexKeyFromQR(id, q, r, k));
		}

		hexVertices[id] = cornerIds;
		hexEdges[id] = [];

		for (let k = 0; k < 6; k++) {
			const vid = cornerIds[k];
			let vertex = vertices[vid];
			if (!vertex) {
				const pt = cornerPoints[k];
				vertex = {
					id: vid,
					x: pt.x,
					y: pt.y,
					hexes: [],
					edges: [],
					neighbors: [],
				};
				vertices[vid] = vertex;
			}
			if (!vertex.hexes.includes(id)) {
				vertex.hexes.push(id);
			}

			const eid = edgeKeyFromQR(id, q, r, k);
			hexEdges[id].push(eid);
			let edge = edges[eid];
			if (!edge) {
				const prevIndex = (k + 5) % 6;
				const prevVid = cornerIds[prevIndex];
				const p1 = cornerPoints[prevIndex];
				const p2 = cornerPoints[k];
				edge = {
					id: eid,
					vertices: [prevVid, vid],
					hexes: [],
					x: normalizeZero((p1.x + p2.x) / 2),
					y: normalizeZero((p1.y + p2.y) / 2),
					angle: normalizeZero(
						(Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI,
					),
				};
				edges[eid] = edge;
			}
			if (!edge.hexes.includes(id)) {
				edge.hexes.push(id);
			}
		}
	}

	for (const edge of Object.values(edges)) {
		const [a, b] = edge.vertices;
		vertices[a].edges.push(edge.id);
		vertices[b].edges.push(edge.id);
		vertices[a].neighbors.push(b);
		vertices[b].neighbors.push(a);
	}

	return {
		hexes: ids,
		vertices,
		edges,
		hexVertices,
		hexEdges,
	};
}

function sameRawKeys(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

/** Create an isolated, bounded LRU + `WeakMap` cache for `buildHexTopology`. */
export function createHexTopologyCache(limit = 64): HexTopologyCache {
	const cache = new Map<string, HexTopology>();
	const refCache = new WeakMap<
		object,
		{ optionsKey: string; rawKeys: string[]; topology: HexTopology }
	>();

	return {
		get size() {
			return cache.size;
		},
		get(hexes, options) {
			const { orientation, size } = resolveOptions(options);
			const optionsKey = `${orientation}:${size}`;
			const rawKeys =
				hexes instanceof Set
					? [...hexes]
					: Array.isArray(hexes)
						? hexes.map((item) =>
								typeof item === 'string' ? item : hexId(item),
							)
						: Object.keys(hexes);

			const cachedByRef = refCache.get(hexes);
			if (
				cachedByRef &&
				cachedByRef.optionsKey === optionsKey &&
				sameRawKeys(cachedByRef.rawKeys, rawKeys) &&
				cache.has(`${optionsKey}:${cachedByRef.topology.hexes.join(';')}`)
			) {
				return cachedByRef.topology;
			}

			const entries = extractEntries(hexes);
			const cacheKey = `${optionsKey}:${entries.map((e) => e.id).join(';')}`;
			const hit = cache.get(cacheKey);
			if (hit) {
				cache.delete(cacheKey);
				cache.set(cacheKey, hit);
				refCache.set(hexes, { optionsKey, rawKeys, topology: hit });
				return hit;
			}

			const topology = buildHexTopology(hexes, { orientation, size });
			if (limit > 0) {
				cache.set(cacheKey, topology);
				if (cache.size > limit) {
					const oldest = cache.keys().next().value;
					if (oldest !== undefined) cache.delete(oldest);
				}
			}
			refCache.set(hexes, { optionsKey, rawKeys, topology });
			return topology;
		},
		clear() {
			cache.clear();
		},
	};
}

const defaultTopologyCache = createHexTopologyCache(64);

/** Convenience memoized wrapper around `buildHexTopology`. */
export function getHexTopology(
	hexes: HexBoardInput,
	options?: HexOptions,
): HexTopology {
	return defaultTopologyCache.get(hexes, options);
}
