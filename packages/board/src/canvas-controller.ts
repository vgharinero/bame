import type {
	Camera,
	MapBounds,
	Point,
	Projection,
	ViewportSize,
	ZoomLimits,
} from './camera.js';
import type { CameraBridge } from './camera-bridge.js';
import { type FocusPointOptions, ViewportController } from './controller.js';
import { FrameLoop } from './frame-loop.js';
import {
	attachBoardGestures,
	type BoardGestureHandle,
	type WheelZoomMode,
} from './gestures.js';

export interface CanvasResizeInfo {
	size: ViewportSize;
	dpr: number;
	rect: { left: number; top: number };
	fontFamily: string;
}

export interface CanvasDrawContext {
	camera: Camera;
	projection: Projection;
	size: ViewportSize;
	dpr: number;
	now: number;
	reducedMotion: boolean;
	hidden: boolean;
}

export interface CanvasCameraSnapshot {
	camera: Camera;
	destination: Camera;
	projection: Projection;
	fit: boolean;
	size: ViewportSize;
}

export interface CanvasBoardControllerOptions {
	host: HTMLElement;
	bounds: MapBounds;
	canvases?: readonly HTMLCanvasElement[];
	limits?: ZoomLimits;
	initialCamera?: Camera;
	cameraBridge?: CameraBridge;
	pan?: boolean;
	zoom?: boolean;
	pinch?: boolean;
	wheelZoom?: WheelZoomMode;
	keyboard?: boolean;
	dragThresholdPx?: number;
	longPressMs?: number;
	/** Optional host-owned reduced-motion source (e.g. an in-app setting) replacing the OS media query. */
	motion?: {
		isReduced: () => boolean;
		subscribe: (listener: () => void) => () => void;
	};
	/** Optional initial CSS cursor applied to `host` (omitted by default so stylesheets stay in charge). */
	cursor?: string | null;
	/** Return `true` while custom visual animations should keep scheduling frames. */
	// biome-ignore lint/suspicious/noConfusingVoidType: allow void-returning callbacks alongside boolean frame continuation
	onDraw: (context: CanvasDrawContext) => boolean | void;
	onResize?: (info: CanvasResizeInfo) => void;
	onCameraChange?: (snapshot: CanvasCameraSnapshot) => void;
	onFontsLoaded?: () => void;
	onPreferencesChange?: (prefs: {
		reducedMotion: boolean;
		hidden: boolean;
	}) => void;
	shouldClaimPointerDown?: (event: PointerEvent, localPoint: Point) => boolean;
	onPointerDown?: (localPoint: Point, event: PointerEvent) => void;
	onPointerUp?: (localPoint: Point, event: PointerEvent) => void;
	onGestureStateChange?: (dragging: boolean) => void;
	onTap?: (localPoint: Point, event: PointerEvent) => void;
	onHover?: (localPoint: Point | null, event?: PointerEvent) => void;
	onLongPress?: (localPoint: Point, event: PointerEvent) => void;
	onContextMenu?: (localPoint: Point, event: MouseEvent) => void;
	requestFrame?: (callback: FrameRequestCallback) => number;
	cancelFrame?: (id: number) => void;
}

/** Resize a `<canvas>` backing store for `size * dpr`; returns `true` when dimensions changed. */
export function resizeCanvasForDpr(
	canvas: HTMLCanvasElement,
	size: ViewportSize,
	dpr: number,
): boolean {
	const safeDpr = Math.max(0.5, dpr || 1);
	const width = Math.max(1, Math.round(size.width * safeDpr));
	const height = Math.max(1, Math.round(size.height * safeDpr));
	if (canvas.width === width && canvas.height === height) return false;
	canvas.width = width;
	canvas.height = height;
	return true;
}

/**
 * Complete Canvas2D viewport runtime coordinating `ViewportController`, `FrameLoop`,
 * `ResizeObserver`, DPR changes, `prefers-reduced-motion`, `visibilitychange`,
 * font loading, multi-pointer gestures, and optional `TableControls` HUD sync.
 */
export class CanvasBoardController {
	readonly viewport: ViewportController;
	private readonly loop: FrameLoop;
	private readonly host: HTMLElement;
	private readonly canvases: readonly HTMLCanvasElement[];
	private readonly doc: Document;
	private readonly win: (Window & typeof globalThis) | null;
	private cameraBridge?: CameraBridge;
	private unregisterBridge?: () => void;
	private detachGestures: () => void;
	private gestureHandle: BoardGestureHandle | null = null;
	private observer: ResizeObserver | null = null;
	private resolutionQuery: MediaQueryList | null = null;
	private motionQuery: MediaQueryList | null = null;
	private unsubscribeMotion?: () => void;
	private size: ViewportSize = { width: 0, height: 0 };
	private rect = { left: 0, top: 0 };
	private dpr = 1;
	private fontFamily = '';
	private previousTime = 0;
	private lastFit = true;
	private disposed = false;

	constructor(private options: CanvasBoardControllerOptions) {
		this.host = options.host;
		this.canvases = options.canvases ?? [];
		this.doc = this.host.ownerDocument;
		this.win = this.doc.defaultView;
		this.cameraBridge = options.cameraBridge;

		const reduced = this.readReducedMotion();
		this.viewport = new ViewportController({
			bounds: options.bounds,
			limits: options.limits,
			initialCamera: options.initialCamera,
			reducedMotion: reduced,
		});
		this.lastFit = this.viewport.isFit();
		this.loop = new FrameLoop(
			this.frame,
			options.requestFrame,
			options.cancelFrame,
		);

		this.detachGestures = attachBoardGestures(this.host, {
			getCamera: () => this.viewport.getCamera(),
			getBounds: () => this.viewport.getBounds(),
			getProjection: () => this.viewport.getProjection(),
			applyCamera: (next) => {
				this.previousTime = 0;
				this.viewport.setCamera(next);
				this.syncControls();
				this.loop.invalidate();
			},
			applyWheelZoom: (factor, point) => {
				this.viewport.animateWheelZoom(factor, point);
				this.syncControls();
				this.loop.invalidate();
			},
			applyKeyboardAction: (key, next) => {
				this.viewport.animateTo(next, key === 'Home' ? 80 : 45);
				this.syncControls();
				this.loop.invalidate();
			},
			limits: options.limits,
			pan: options.pan,
			zoom: options.zoom,
			pinch: options.pinch,
			wheelZoom: options.wheelZoom,
			keyboard: options.keyboard,
			dragThresholdPx: options.dragThresholdPx,
			longPressMs: options.longPressMs,
			shouldClaimPointerDown: options.shouldClaimPointerDown,
			onPointerDown: options.onPointerDown,
			onPointerUp: options.onPointerUp,
			onGestureStateChange: (dragging) => {
				this.cameraBridge?.setDragging(dragging);
				options.onGestureStateChange?.(dragging);
			},
			onTap: options.onTap,
			onHover: options.onHover,
			onLongPress: options.onLongPress,
			onContextMenu: options.onContextMenu,
			onAttach: (handle) => {
				this.gestureHandle = handle;
			},
		});

		if (options.cursor !== undefined && options.cursor !== null) {
			this.setCursor(options.cursor);
		}

		try {
			if (typeof ResizeObserver !== 'undefined') {
				this.observer = new ResizeObserver(this.resize);
				this.observer.observe(this.host);
			}
			this.resize();
			this.watchResolution();
			this.watchMotion();
			this.win?.addEventListener('scroll', this.resize, true);
			this.win?.addEventListener('resize', this.resize);
			this.doc.addEventListener('visibilitychange', this.onVisibilityChange);
			this.doc.fonts?.addEventListener?.('loadingdone', this.onFontsLoaded);
			void this.doc.fonts?.ready?.then(() => {
				if (!this.disposed) this.onFontsLoaded();
			});

			if (this.cameraBridge) {
				this.unregisterBridge = this.cameraBridge.register({
					fit: this.fit,
					zoom: this.zoomBy,
					panFrom: this.beginExternalPan,
					focusWorldPoint: this.focusWorldPoint,
					worldToScreen: (point) =>
						this.disposed || !this.size.width || !this.size.height
							? null
							: this.viewport.worldToScreen(point),
					screenToWorld: (point) =>
						this.disposed || !this.size.width || !this.size.height
							? null
							: this.viewport.screenToWorld(point),
				});
				this.syncControls(true);
			}
		} catch (error) {
			this.dispose();
			throw error;
		}
	}

	private readReducedMotion(): boolean {
		if (this.options.motion) return this.options.motion.isReduced();
		if (!this.win || typeof this.win.matchMedia !== 'function') return false;
		return this.win.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	private readDpr(): number {
		return Math.max(0.5, this.win?.devicePixelRatio || 1);
	}

	private isHidden(): boolean {
		return Boolean(this.doc.hidden);
	}

	private watchMotion(): void {
		if (this.options.motion) {
			this.unsubscribeMotion = this.options.motion.subscribe(
				this.onMotionChange,
			);
			return;
		}
		if (!this.win || typeof this.win.matchMedia !== 'function') return;
		this.motionQuery = this.win.matchMedia('(prefers-reduced-motion: reduce)');
		this.motionQuery.addEventListener?.('change', this.onMotionChange);
	}

	private onMotionChange = (): void => {
		const reduced = this.readReducedMotion();
		this.viewport.setReducedMotion(reduced);
		this.options.onPreferencesChange?.({
			reducedMotion: reduced,
			hidden: this.isHidden(),
		});
		this.syncControls();
		this.loop.invalidate();
	};

	private watchResolution = (): void => {
		this.resolutionQuery?.removeEventListener?.('change', this.watchResolution);
		if (!this.win || typeof this.win.matchMedia !== 'function') return;
		this.resolutionQuery = this.win.matchMedia(
			`(resolution: ${this.readDpr()}dppx)`,
		);
		this.resolutionQuery.addEventListener?.('change', this.watchResolution);
		this.resize();
	};

	private onVisibilityChange = (): void => {
		const hidden = this.isHidden();
		this.previousTime = 0;
		this.options.onPreferencesChange?.({
			reducedMotion: this.viewport.getReducedMotion(),
			hidden,
		});
		if (hidden) this.loop.stop();
		else this.loop.invalidate();
	};

	private onFontsLoaded = (): void => {
		this.fontFamily = '';
		this.options.onFontsLoaded?.();
		this.resize();
	};

	private syncLayout(): void {
		const rect = this.host.getBoundingClientRect();
		const nextSize = { width: rect.width, height: rect.height };
		const nextRect = { left: rect.left, top: rect.top };
		const nextDpr = this.readDpr();
		const nextFont =
			this.win && typeof this.win.getComputedStyle === 'function'
				? this.win.getComputedStyle(this.host).fontFamily
				: '';

		const changed =
			nextSize.width !== this.size.width ||
			nextSize.height !== this.size.height ||
			nextRect.left !== this.rect.left ||
			nextRect.top !== this.rect.top ||
			nextDpr !== this.dpr ||
			nextFont !== this.fontFamily;

		this.size = nextSize;
		this.rect = nextRect;
		this.dpr = nextDpr;
		this.fontFamily = nextFont;

		if (nextSize.width > 0 && nextSize.height > 0) {
			this.viewport.setViewportSize(nextSize);
			for (const canvas of this.canvases) {
				resizeCanvasForDpr(canvas, nextSize, nextDpr);
			}
		}
		if (changed) {
			this.options.onResize?.({
				size: { ...this.size },
				dpr: this.dpr,
				rect: { ...this.rect },
				fontFamily: this.fontFamily,
			});
			this.emitCameraChange();
		}
	}

	resize = (): void => {
		if (this.disposed) return;
		this.syncLayout();
		this.loop.invalidate();
	};

	private emitCameraChange(): void {
		if (!this.options.onCameraChange) return;
		this.options.onCameraChange({
			camera: this.viewport.getCamera(),
			destination: this.viewport.getDestination(),
			projection: this.viewport.getProjection(),
			fit: this.viewport.isFit(),
			size: { ...this.size },
		});
	}

	private syncControls(force = false): void {
		if (this.cameraBridge) {
			const fit = this.viewport.isFit();
			if (force || fit !== this.lastFit) {
				this.lastFit = fit;
				this.cameraBridge.setFit(fit);
			}
			this.cameraBridge.setZoom(this.viewport.getDestination().zoom);
		}
		if (!force) {
			this.emitCameraChange();
		}
	}

	private frame = (now: number): boolean => {
		if (this.disposed || this.isHidden()) return false;
		if (this.dpr !== this.readDpr()) {
			this.syncLayout();
		}
		let cameraAnimating = false;
		if (this.viewport.isAnimating()) {
			const elapsed = this.previousTime
				? Math.min(64, Math.max(0, now - this.previousTime))
				: 16.7;
			cameraAnimating = this.viewport.stepAnimation(elapsed);
			this.syncControls();
		}
		this.previousTime = now;

		const visualAnimating = Boolean(
			this.options.onDraw({
				camera: this.viewport.getCamera(),
				projection: this.viewport.getProjection(),
				size: { ...this.size },
				dpr: this.dpr,
				now,
				reducedMotion: this.viewport.getReducedMotion(),
				hidden: false,
			}),
		);

		const active = cameraAnimating || visualAnimating;
		if (!active) this.previousTime = 0;
		return active;
	};

	invalidate = (): void => {
		this.loop.invalidate();
	};

	fit = (): void => {
		this.viewport.animateFit();
		this.syncControls();
		this.loop.invalidate();
	};

	zoomBy = (factor: number, screenPoint?: Point): void => {
		this.viewport.animateZoomBy(factor, screenPoint);
		this.syncControls();
		this.loop.invalidate();
	};

	focusWorldPoint = (point: Point, options?: FocusPointOptions): void => {
		this.viewport.focusWorldPoint(point, options);
		this.syncControls();
		this.loop.invalidate();
	};

	beginExternalPan = (event: PointerEvent, onTap?: () => void): void => {
		this.gestureHandle?.beginExternalPan(event, onTap);
	};

	setBounds(bounds: MapBounds): void {
		this.viewport.setBounds(bounds);
		this.syncControls();
		this.loop.invalidate();
	}

	getCursor(): string {
		return this.host.style.cursor;
	}

	setCursor(cursor: string | null): void {
		this.host.style.cursor = cursor ?? '';
	}

	getSize(): ViewportSize {
		return { ...this.size };
	}

	getDpr(): number {
		return this.dpr;
	}

	getRect(): { left: number; top: number } {
		return { ...this.rect };
	}

	inspect() {
		return {
			camera: this.viewport.getCamera(),
			destination: this.viewport.getDestination(),
			projection: this.viewport.getProjection(),
			bounds: this.viewport.getBounds(),
			size: this.getSize(),
			dpr: this.dpr,
		};
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.unregisterBridge?.();
		this.unregisterBridge = undefined;
		this.detachGestures();
		this.loop.dispose();
		this.observer?.disconnect();
		this.resolutionQuery?.removeEventListener?.('change', this.watchResolution);
		this.motionQuery?.removeEventListener?.('change', this.onMotionChange);
		this.unsubscribeMotion?.();
		this.unsubscribeMotion = undefined;
		this.win?.removeEventListener('scroll', this.resize, true);
		this.win?.removeEventListener('resize', this.resize);
		this.doc.removeEventListener('visibilitychange', this.onVisibilityChange);
		this.doc.fonts?.removeEventListener?.('loadingdone', this.onFontsLoaded);
	}
}
