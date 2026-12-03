export interface TextSprite {
	canvas: HTMLCanvasElement;
	width: number;
	height: number;
	left: number;
	top: number;
	textWidth: number;
	ascent: number;
	descent: number;
}

export interface TextCacheOptions {
	padding?: number;
	/** Maximum cached sprites before least-recently-used backing canvases are released (defaults to `512`). */
	maxEntries?: number;
	createCanvas?: () => HTMLCanvasElement;
}

export interface TextDrawOptions {
	bold?: boolean;
	align?: CanvasTextAlign;
	baseline?: CanvasTextBaseline;
}

/**
 * Bounded LRU glyph-sprite cache rasterized at target maximum resolution so
 * zoomed Canvas2D text stays crisp without font-size thrashing across frames.
 */
export class TextCache {
	private sprites = new Map<string, TextSprite>();
	private readonly resolution: number;
	private readonly padding: number;
	private readonly maxEntries: number;
	private readonly createCanvas: () => HTMLCanvasElement;

	constructor(
		resolution: number,
		private family: string,
		options?: TextCacheOptions,
	) {
		this.resolution = Math.max(0.01, resolution);
		this.padding = Math.max(0, options?.padding ?? 3);
		const max = options?.maxEntries ?? 512;
		this.maxEntries = Number.isFinite(max) ? Math.max(1, max) : Infinity;
		this.createCanvas =
			options?.createCanvas ?? (() => document.createElement('canvas'));
	}

	get size(): number {
		return this.sprites.size;
	}

	get(text: string, size: number, color: string, bold = false): TextSprite {
		const key = `${text}|${size}|${color}|${bold}`;
		const existing = this.sprites.get(key);
		if (existing) {
			this.sprites.delete(key);
			this.sprites.set(key, existing);
			return existing;
		}

		const canvas = this.createCanvas();
		const context = canvas.getContext('2d');
		if (!context) {
			throw new Error('2D canvas context unavailable for TextCache');
		}

		const pixels = size * this.resolution;
		const font = `${bold ? '700' : '400'} ${pixels}px ${this.family}`;
		context.font = font;
		context.textAlign = 'center';
		const metrics = context.measureText(text);

		const ascentPx = metrics.actualBoundingBoxAscent ?? pixels * 0.8;
		const descentPx = metrics.actualBoundingBoxDescent ?? pixels * 0.2;
		const left =
			Math.ceil(
				Math.max(metrics.actualBoundingBoxLeft ?? 0, metrics.width / 2),
			) + this.padding;
		const right =
			Math.ceil(
				Math.max(metrics.actualBoundingBoxRight ?? 0, metrics.width / 2),
			) + this.padding;
		const top = Math.ceil(ascentPx) + this.padding;
		const bottom = Math.ceil(descentPx) + this.padding;

		canvas.width = Math.max(1, left + right);
		canvas.height = Math.max(1, top + bottom);

		context.font = font;
		context.textAlign = 'center';
		context.fillStyle = color;
		context.fillText(text, left, top);

		const sprite: TextSprite = {
			canvas,
			width: canvas.width / this.resolution,
			height: canvas.height / this.resolution,
			left: left / this.resolution,
			top: top / this.resolution,
			textWidth: metrics.width / this.resolution,
			ascent: ascentPx / this.resolution,
			descent: descentPx / this.resolution,
		};

		this.sprites.set(key, sprite);
		if (this.sprites.size > this.maxEntries) {
			const oldest = this.sprites.keys().next().value;
			if (oldest !== undefined) {
				const evicted = this.sprites.get(oldest);
				if (evicted) {
					evicted.canvas.width = 0;
					evicted.canvas.height = 0;
				}
				this.sprites.delete(oldest);
			}
		}
		return sprite;
	}

	draw(
		context: CanvasRenderingContext2D,
		text: string,
		x: number,
		y: number,
		size: number,
		color: string,
		boldOrOptions: boolean | TextDrawOptions = false,
	): void {
		const opts: TextDrawOptions =
			typeof boldOrOptions === 'boolean'
				? { bold: boldOrOptions }
				: boldOrOptions;
		const sprite = this.get(text, size, color, opts.bold ?? false);
		const align = opts.align ?? 'center';
		const baseline = opts.baseline ?? 'alphabetic';

		let dx = x - sprite.left;
		if (align === 'left' || align === 'start') {
			dx = x - (sprite.left - sprite.textWidth / 2);
		} else if (align === 'right' || align === 'end') {
			dx = x - (sprite.left + sprite.textWidth / 2);
		}

		let dy = y - sprite.top;
		if (baseline === 'middle') {
			dy = y - (sprite.top - (sprite.ascent - sprite.descent) / 2);
		} else if (baseline === 'top' || baseline === 'hanging') {
			dy = y - (sprite.top - sprite.ascent);
		} else if (baseline === 'bottom' || baseline === 'ideographic') {
			dy = y - (sprite.top + sprite.descent);
		}

		context.drawImage(sprite.canvas, dx, dy, sprite.width, sprite.height);
	}

	clear(): void {
		this.dispose();
	}

	dispose(): void {
		for (const sprite of this.sprites.values()) {
			sprite.canvas.width = 0;
			sprite.canvas.height = 0;
		}
		this.sprites.clear();
	}
}
