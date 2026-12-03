export type VectorPoint = { x: number; y: number };

export type VectorShape =
	| {
			tag: 'path';
			d: string;
			fill?: boolean | string;
			stroke?: boolean | string;
	  }
	| {
			tag: 'circle';
			cx: number;
			cy: number;
			r: number;
			fill?: boolean | string;
			stroke?: boolean | string;
	  }
	| {
			tag: 'ellipse';
			cx: number;
			cy: number;
			rx: number;
			ry: number;
			fill?: boolean | string;
			stroke?: boolean | string;
	  }
	| {
			tag: 'rect';
			x: number;
			y: number;
			width: number;
			height: number;
			rx?: number;
			fill?: boolean | string;
			stroke?: boolean | string;
	  }
	| {
			tag: 'line';
			x1: number;
			y1: number;
			x2: number;
			y2: number;
			fill?: boolean | string;
			stroke?: boolean | string;
	  }
	| {
			tag: 'polyline' | 'polygon';
			points: string | readonly VectorPoint[];
			fill?: boolean | string;
			stroke?: boolean | string;
	  };

/** Generic SVG element tuple `[tag, attrs]` (compatible with SVG AST icon packs). */
export type VectorSvgTuple = readonly [
	tag: string,
	attrs: Readonly<Record<string, string | number | boolean | undefined>>,
];

export type VectorIconElement = VectorShape | VectorSvgTuple;

export type VectorIconSource =
	| string
	| Path2D
	| readonly VectorIconElement[]
	| {
			/** Coordinate space width/height of the icon artwork (defaults to `24`). */
			viewBox?: number;
			elements: readonly VectorIconElement[];
	  }
	| {
			viewBox?: number;
			path: Path2D;
			fill?: boolean;
			stroke?: boolean;
	  };

export interface VectorIconsOptions {
	/** Default icon viewBox size when not specified per icon (defaults to `24`). */
	viewBox?: number;
	lineWidth?: number;
	lineCap?: CanvasLineCap;
	lineJoin?: CanvasLineJoin;
}

export interface VectorIconDrawOptions {
	lineWidth?: number;
	viewBox?: number;
}

interface CompiledPath {
	path: Path2D;
	fill: boolean;
	stroke: boolean;
}

interface CompiledIcon {
	viewBox: number;
	paths: CompiledPath[];
}

function parsePoints(raw: string | readonly VectorPoint[]): VectorPoint[] {
	if (Array.isArray(raw)) return [...raw];
	const nums = String(raw)
		.trim()
		.split(/[\s,]+/)
		.filter(Boolean)
		.map(Number);
	const points: VectorPoint[] = [];
	for (let i = 0; i + 1 < nums.length; i += 2) {
		const x = nums[i];
		const y = nums[i + 1];
		if (Number.isFinite(x) && Number.isFinite(y)) {
			points.push({ x, y });
		}
	}
	return points;
}

function resolveFlags(
	fillAttr: string | number | boolean | undefined,
	strokeAttr: string | number | boolean | undefined,
): { fill: boolean; stroke: boolean } {
	return {
		fill: fillAttr !== undefined && fillAttr !== 'none' && fillAttr !== false,
		stroke: strokeAttr !== 'none' && strokeAttr !== false,
	};
}

function compileShape(shape: VectorShape): CompiledPath | undefined {
	const { fill, stroke } = resolveFlags(shape.fill, shape.stroke);
	if (shape.tag === 'path') {
		return { path: new Path2D(shape.d), fill, stroke };
	}
	const path = new Path2D();
	if (shape.tag === 'circle') {
		path.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2);
	} else if (shape.tag === 'ellipse') {
		path.ellipse(shape.cx, shape.cy, shape.rx, shape.ry, 0, 0, Math.PI * 2);
	} else if (shape.tag === 'rect') {
		if (
			shape.rx !== undefined &&
			shape.rx > 0 &&
			typeof path.roundRect === 'function'
		) {
			path.roundRect(shape.x, shape.y, shape.width, shape.height, shape.rx);
		} else {
			path.rect(shape.x, shape.y, shape.width, shape.height);
		}
	} else if (shape.tag === 'line') {
		path.moveTo(shape.x1, shape.y1);
		path.lineTo(shape.x2, shape.y2);
	} else {
		const pts = parsePoints(shape.points);
		if (pts.length === 0) return undefined;
		path.moveTo(pts[0].x, pts[0].y);
		for (let i = 1; i < pts.length; i++) {
			path.lineTo(pts[i].x, pts[i].y);
		}
		if (shape.tag === 'polygon') path.closePath();
	}
	return { path, fill, stroke };
}

function compileTuple([tag, attrs]: VectorSvgTuple): CompiledPath | undefined {
	const fill =
		attrs.fill !== undefined && attrs.fill !== 'none' && attrs.fill !== false;
	const stroke = attrs.stroke !== 'none' && attrs.stroke !== false;
	if (tag === 'path') {
		return compileShape({
			tag: 'path',
			d: String(attrs.d ?? ''),
			fill,
			stroke,
		});
	}
	if (tag === 'circle') {
		return compileShape({
			tag: 'circle',
			cx: Number(attrs.cx ?? 0),
			cy: Number(attrs.cy ?? 0),
			r: Number(attrs.r ?? 0),
			fill,
			stroke,
		});
	}
	if (tag === 'ellipse') {
		return compileShape({
			tag: 'ellipse',
			cx: Number(attrs.cx ?? 0),
			cy: Number(attrs.cy ?? 0),
			rx: Number(attrs.rx ?? 0),
			ry: Number(attrs.ry ?? 0),
			fill,
			stroke,
		});
	}
	if (tag === 'rect') {
		return compileShape({
			tag: 'rect',
			x: Number(attrs.x ?? 0),
			y: Number(attrs.y ?? 0),
			width: Number(attrs.width ?? 0),
			height: Number(attrs.height ?? 0),
			rx: Number(attrs.rx ?? attrs.ry ?? 0),
			fill,
			stroke,
		});
	}
	if (tag === 'line') {
		return compileShape({
			tag: 'line',
			x1: Number(attrs.x1 ?? 0),
			y1: Number(attrs.y1 ?? 0),
			x2: Number(attrs.x2 ?? 0),
			y2: Number(attrs.y2 ?? 0),
			fill,
			stroke,
		});
	}
	if (tag === 'polyline' || tag === 'polygon') {
		return compileShape({
			tag,
			points: String(attrs.points ?? ''),
			fill,
			stroke,
		});
	}
	return undefined;
}

function compileSource(
	source: VectorIconSource,
	defaultViewBox: number,
): CompiledIcon {
	if (typeof source === 'string') {
		return {
			viewBox: defaultViewBox,
			paths: [{ path: new Path2D(source), fill: false, stroke: true }],
		};
	}
	if (typeof Path2D !== 'undefined' && source instanceof Path2D) {
		return {
			viewBox: defaultViewBox,
			paths: [{ path: source, fill: false, stroke: true }],
		};
	}
	if (!Array.isArray(source) && 'path' in source) {
		return {
			viewBox: source.viewBox ?? defaultViewBox,
			paths: [
				{
					path: source.path,
					fill: source.fill ?? false,
					stroke: source.stroke ?? true,
				},
			],
		};
	}
	const hasElements = !Array.isArray(source) && 'elements' in source;
	const elements = hasElements
		? source.elements
		: (source as readonly VectorIconElement[]);
	const viewBox = hasElements
		? (source.viewBox ?? defaultViewBox)
		: defaultViewBox;
	const paths: CompiledPath[] = [];
	for (const element of elements) {
		const compiled =
			'tag' in element ? compileShape(element) : compileTuple(element);
		if (compiled) paths.push(compiled);
	}
	return { viewBox, paths };
}

/**
 * Compiles SVG path strings, structured vector descriptors, `Path2D` shapes, or
 * `[tag, attrs]` SVG tuples into `Path2D` objects once and draws them at any
 * Canvas2D scale and DPR.
 */
export class VectorIcons<TKey extends string = string> {
	private registry = new Map<TKey, VectorIconSource>();
	private compiled = new Map<TKey, CompiledIcon>();
	private readonly defaultViewBox: number;
	private readonly defaultLineWidth: number;
	private readonly lineCap: CanvasLineCap;
	private readonly lineJoin: CanvasLineJoin;

	constructor(
		initial?: Partial<Record<TKey, VectorIconSource>>,
		options?: VectorIconsOptions,
	) {
		this.defaultViewBox = options?.viewBox ?? 24;
		this.defaultLineWidth = options?.lineWidth ?? 1.75;
		this.lineCap = options?.lineCap ?? 'round';
		this.lineJoin = options?.lineJoin ?? 'round';
		if (initial) this.registerAll(initial);
	}

	get size(): number {
		return this.compiled.size;
	}

	register(key: TKey, source: VectorIconSource): void {
		this.registry.set(key, source);
		this.compiled.delete(key);
	}

	registerAll(entries: Partial<Record<TKey, VectorIconSource>>): void {
		for (const key of Object.keys(entries) as TKey[]) {
			const source = entries[key];
			if (source !== undefined) this.register(key, source);
		}
	}

	has(key: TKey): boolean {
		return this.registry.has(key) || this.compiled.has(key);
	}

	compile(key: TKey, source?: VectorIconSource): CompiledIcon {
		const existing = this.compiled.get(key);
		if (existing && source === undefined) return existing;
		const resolved = source ?? this.registry.get(key);
		if (resolved === undefined) {
			throw new Error(`Unknown vector icon: "${key}"`);
		}
		if (source !== undefined) {
			this.registry.set(key, source);
		}
		const entry = compileSource(resolved, this.defaultViewBox);
		this.compiled.set(key, entry);
		return entry;
	}

	draw(
		ctx: CanvasRenderingContext2D,
		icon: TKey | VectorIconSource,
		x: number,
		y: number,
		size: number,
		color: string,
		options?: VectorIconDrawOptions,
	): void {
		const entry =
			typeof icon === 'string' && this.has(icon as TKey)
				? this.compile(icon as TKey)
				: typeof icon === 'string'
					? compileSource(icon, options?.viewBox ?? this.defaultViewBox)
					: compileSource(icon, options?.viewBox ?? this.defaultViewBox);

		const viewBox = options?.viewBox ?? entry.viewBox;
		const scale = size / viewBox;
		ctx.save();
		ctx.translate(x - size / 2, y - size / 2);
		ctx.scale(scale, scale);
		ctx.strokeStyle = color;
		ctx.fillStyle = color;
		ctx.lineWidth = options?.lineWidth ?? this.defaultLineWidth;
		ctx.lineCap = this.lineCap;
		ctx.lineJoin = this.lineJoin;
		for (const { path, fill, stroke } of entry.paths) {
			if (fill) ctx.fill(path);
			if (stroke) ctx.stroke(path);
		}
		ctx.restore();
	}

	delete(key: TKey): boolean {
		const removedRegistry = this.registry.delete(key);
		const removedCompiled = this.compiled.delete(key);
		return removedRegistry || removedCompiled;
	}

	clear(): void {
		this.compiled.clear();
	}
}
