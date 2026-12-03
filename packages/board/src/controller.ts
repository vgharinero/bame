import {
	anchorFromScreen,
	approachCamera,
	type Camera,
	constrainCamera,
	FIT_CAMERA,
	isFitCamera,
	type MapBounds,
	type Point,
	type Projection,
	projectCamera,
	screenToWorld,
	type ViewportSize,
	wheelZoomCamera,
	worldToScreen,
	type ZoomLimits,
	zoomCamera,
} from './camera.js';

export interface ViewportControllerOptions {
	bounds: MapBounds;
	viewport?: ViewportSize;
	limits?: ZoomLimits;
	initialCamera?: Camera;
	reducedMotion?: boolean;
}

export interface FocusPointOptions {
	minZoom?: number;
	animate?: boolean;
	responseMs?: number;
	/** Skip panning when the world point already lies within this CSS-pixel margin inside the viewport (and `minZoom` is met). */
	onlyIfOutsideMarginPx?: number;
}

/**
 * Renderer-independent board camera controller owning fit-relative camera
 * state, CSS-pixel projection, constraints, smooth animations, and observer notifications.
 */
export class ViewportController {
	private bounds: MapBounds;
	private viewport: ViewportSize;
	private limits?: ZoomLimits;
	private camera: Camera;
	private destination: Camera;
	private reducedMotion: boolean;
	private responseMs = 45;
	private listeners = new Set<
		(camera: Camera, projection: Projection) => void
	>();

	constructor(options: ViewportControllerOptions) {
		this.bounds = { ...options.bounds };
		this.viewport = options.viewport ?? { width: 800, height: 600 };
		this.limits = options.limits;
		this.reducedMotion = options.reducedMotion ?? false;
		this.camera = constrainCamera(
			this.bounds,
			options.initialCamera ?? { ...FIT_CAMERA },
			this.limits,
		);
		this.destination = this.camera;
	}

	getCamera(): Camera {
		return { ...this.camera };
	}

	getDestination(): Camera {
		return { ...this.destination };
	}

	isFit(): boolean {
		return isFitCamera(this.bounds, this.camera);
	}

	isAnimating(): boolean {
		return (
			this.camera.x !== this.destination.x ||
			this.camera.y !== this.destination.y ||
			this.camera.zoom !== this.destination.zoom
		);
	}

	getReducedMotion(): boolean {
		return this.reducedMotion;
	}

	setReducedMotion(reduced: boolean): void {
		if (this.reducedMotion === reduced) return;
		this.reducedMotion = reduced;
		if (reduced && this.isAnimating()) {
			this.camera = this.destination;
			this.emit();
		}
	}

	getBounds(): MapBounds {
		return { ...this.bounds };
	}

	getViewportSize(): ViewportSize {
		return { ...this.viewport };
	}

	getProjection(): Projection {
		return projectCamera(this.bounds, this.camera, this.viewport);
	}

	setBounds(bounds: MapBounds): void {
		this.bounds = { ...bounds };
		this.camera = constrainCamera(this.bounds, this.camera, this.limits);
		this.destination = constrainCamera(
			this.bounds,
			this.destination,
			this.limits,
		);
		this.emit();
	}

	setViewportSize(size: ViewportSize): void {
		if (
			size.width === this.viewport.width &&
			size.height === this.viewport.height
		) {
			return;
		}
		this.viewport = { ...size };
		this.emit();
	}

	setCamera(next: Camera): void {
		const constrained = constrainCamera(this.bounds, next, this.limits);
		this.camera = constrained;
		this.destination = constrained;
		this.emit();
	}

	/** Update animation target without snapping the current visible camera. */
	setDestination(next: Camera): void {
		this.destination = constrainCamera(this.bounds, next, this.limits);
		if (this.reducedMotion && this.isAnimating()) {
			this.camera = this.destination;
			this.emit();
		}
	}

	/** Update animation target with response tuning; snaps immediately under reduced motion. */
	animateTo(next: Camera, responseMs = 45): void {
		this.responseMs = responseMs;
		this.setDestination(next);
	}

	/** Replace current visible camera during animation steps without canceling destination. */
	setVisibleCamera(next: Camera): void {
		this.camera = constrainCamera(this.bounds, next, this.limits);
		this.emit();
	}

	fit(): void {
		this.setCamera({ ...FIT_CAMERA });
	}

	animateFit(responseMs = 80): void {
		this.animateTo({ ...FIT_CAMERA }, responseMs);
	}

	pan(dxScreen: number, dyScreen: number): void {
		const projection = this.getProjection();
		if (!projection.scale) return;
		this.setCamera({
			...this.camera,
			x: this.camera.x - dxScreen / projection.scale,
			y: this.camera.y - dyScreen / projection.scale,
		});
	}

	zoomAt(factor: number, screenPoint: Point): void {
		const anchor = anchorFromScreen(
			this.bounds,
			this.getProjection(),
			screenPoint,
		);
		this.setCamera(
			zoomCamera(this.bounds, this.camera, factor, anchor, this.limits),
		);
	}

	zoomBy(factor: number, screenPoint?: Point): void {
		if (screenPoint) {
			this.zoomAt(factor, screenPoint);
			return;
		}
		this.setCamera(
			zoomCamera(
				this.bounds,
				this.camera,
				factor,
				{ x: this.camera.x, y: this.camera.y },
				this.limits,
			),
		);
	}

	animateZoomBy(factor: number, screenPoint?: Point, responseMs = 45): void {
		const anchor = screenPoint
			? anchorFromScreen(this.bounds, this.getProjection(), screenPoint)
			: { x: this.destination.x, y: this.destination.y };
		this.animateTo(
			zoomCamera(this.bounds, this.destination, factor, anchor, this.limits),
			responseMs,
		);
	}

	wheelZoom(factor: number, screenPoint: Point): void {
		const anchor = anchorFromScreen(
			this.bounds,
			this.getProjection(),
			screenPoint,
		);
		this.destination = wheelZoomCamera(
			this.bounds,
			this.camera,
			this.destination,
			factor,
			anchor,
			this.limits,
		);
		this.camera = this.destination;
		this.emit();
	}

	animateWheelZoom(factor: number, screenPoint: Point, responseMs = 45): void {
		const anchor = anchorFromScreen(
			this.bounds,
			this.getProjection(),
			screenPoint,
		);
		this.animateTo(
			wheelZoomCamera(
				this.bounds,
				this.camera,
				this.destination,
				factor,
				anchor,
				this.limits,
			),
			responseMs,
		);
	}

	focusWorldPoint(point: Point, options?: FocusPointOptions): void {
		const minZoomMet =
			options?.minZoom === undefined ||
			this.destination.zoom >= options.minZoom;
		if (options?.onlyIfOutsideMarginPx !== undefined && minZoomMet) {
			const projection = this.getProjection();
			if (projection.scale > 0) {
				const screen = worldToScreen(projection, point);
				const margin = Math.max(0, options.onlyIfOutsideMarginPx);
				if (
					screen.x >= margin &&
					screen.y >= margin &&
					screen.x <= this.viewport.width - margin &&
					screen.y <= this.viewport.height - margin
				) {
					return;
				}
			}
		}
		const targetCamera = constrainCamera(
			this.bounds,
			{
				x: point.x - this.bounds.x - this.bounds.width / 2,
				y: point.y - this.bounds.y - this.bounds.height / 2,
				zoom:
					options?.minZoom !== undefined
						? Math.max(this.destination.zoom, options.minZoom)
						: this.destination.zoom,
			},
			this.limits,
		);
		if (options?.animate === false) {
			this.setCamera(targetCamera);
		} else {
			this.animateTo(targetCamera, options?.responseMs ?? 80);
		}
	}

	stepAnimation(elapsedMs: number, responseMs?: number): boolean {
		if (!this.isAnimating()) {
			this.camera = this.destination;
			return false;
		}
		if (this.reducedMotion) {
			this.camera = this.destination;
			this.emit();
			return false;
		}
		const next = approachCamera(
			this.camera,
			this.destination,
			elapsedMs,
			responseMs ?? this.responseMs,
		);
		const error = Math.max(
			(Math.abs(next.x - this.destination.x) * this.destination.zoom) /
				Math.max(1e-6, this.bounds.width),
			(Math.abs(next.y - this.destination.y) * this.destination.zoom) /
				Math.max(1e-6, this.bounds.height),
			Math.abs(this.destination.zoom / next.zoom - 1),
		);
		this.camera = error < 0.00001 ? this.destination : next;
		this.emit();
		return this.isAnimating();
	}

	screenToWorld(point: Point): Point {
		return screenToWorld(this.getProjection(), point);
	}

	worldToScreen(point: Point): Point {
		return worldToScreen(this.getProjection(), point);
	}

	subscribe(
		listener: (camera: Camera, projection: Projection) => void,
	): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emit(): void {
		const camera = this.getCamera();
		const projection = this.getProjection();
		for (const listener of this.listeners) {
			listener(camera, projection);
		}
	}
}
