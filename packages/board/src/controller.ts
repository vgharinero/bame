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
}

/**
 * Renderer-independent board camera controller owning fit-relative camera
 * state, CSS-pixel projection, constraints, and observer notifications.
 */
export class ViewportController {
	private bounds: MapBounds;
	private viewport: ViewportSize;
	private limits?: ZoomLimits;
	private camera: Camera;
	private destination: Camera;
	private listeners = new Set<
		(camera: Camera, projection: Projection) => void
	>();

	constructor(options: ViewportControllerOptions) {
		this.bounds = { ...options.bounds };
		this.viewport = options.viewport ?? { width: 800, height: 600 };
		this.limits = options.limits;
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
	}

	/** Replace current visible camera during animation steps without canceling destination. */
	setVisibleCamera(next: Camera): void {
		this.camera = constrainCamera(this.bounds, next, this.limits);
		this.emit();
	}

	fit(): void {
		this.setCamera({ ...FIT_CAMERA });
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

	stepAnimation(elapsedMs: number, responseMs = 45): boolean {
		if (this.camera === this.destination) return false;
		const next = approachCamera(
			this.camera,
			this.destination,
			elapsedMs,
			responseMs,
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
		return this.camera !== this.destination;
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
