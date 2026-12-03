export interface Point {
	x: number;
	y: number;
}

export interface MapBounds extends Point {
	width: number;
	height: number;
}

export interface Camera extends Point {
	/** Fit-relative zoom factor (`1` fits `bounds` cleanly inside the viewport). */
	zoom: number;
}

export interface ViewportSize {
	width: number;
	height: number;
}

export interface Projection {
	scale: number;
	x: number;
	y: number;
}

export interface ZoomLimits {
	minZoom?: number;
	maxZoom?: number;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 6;
export const FIT_CAMERA: Camera = { x: 0, y: 0, zoom: 1 };

export function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function clampZoom(zoom: number, limits?: ZoomLimits): number {
	return clamp(zoom, limits?.minZoom ?? MIN_ZOOM, limits?.maxZoom ?? MAX_ZOOM);
}

/**
 * Project world coordinates to CSS pixels using fit-relative `camera.zoom`.
 * Renderers can apply `devicePixelRatio` independently when backing stores scale.
 */
export function projectCamera(
	bounds: MapBounds,
	camera: Camera,
	size: ViewportSize,
): Projection {
	const safeW = Math.max(1e-6, bounds.width);
	const safeH = Math.max(1e-6, bounds.height);
	const scale = Math.min(size.width / safeW, size.height / safeH) * camera.zoom;
	return {
		scale,
		x: size.width / 2 - (bounds.x + bounds.width / 2 + camera.x) * scale,
		y: size.height / 2 - (bounds.y + bounds.height / 2 + camera.y) * scale,
	};
}

export function screenToWorld(projection: Projection, point: Point): Point {
	if (!projection.scale) return { x: 0, y: 0 };
	return {
		x: (point.x - projection.x) / projection.scale,
		y: (point.y - projection.y) / projection.scale,
	};
}

export function worldToScreen(projection: Projection, point: Point): Point {
	return {
		x: point.x * projection.scale + projection.x,
		y: point.y * projection.scale + projection.y,
	};
}

/** Convert a viewport point to a camera-anchor offset relative to board center. */
export function anchorFromScreen(
	bounds: MapBounds,
	projection: Projection,
	point: Point,
): Point {
	const world = screenToWorld(projection, point);
	return {
		x: world.x - bounds.x - bounds.width / 2,
		y: world.y - bounds.y - bounds.height / 2,
	};
}

export function cameraView(bounds: MapBounds, camera: Camera): MapBounds {
	const width = bounds.width / camera.zoom;
	const height = bounds.height / camera.zoom;
	return {
		x: bounds.x + bounds.width / 2 + camera.x - width / 2,
		y: bounds.y + bounds.height / 2 + camera.y - height / 2,
		width,
		height,
	};
}

/** Keep a recoverable portion of even a long, narrow map visible on screen. */
export function constrainCamera(
	bounds: MapBounds,
	camera: Camera,
	limits?: ZoomLimits,
): Camera {
	const zoom = clampZoom(camera.zoom, limits);
	const limit = (size: number) =>
		size / 2 + size / zoom / 2 - Math.min(size, size / zoom) * 0.2;
	return {
		zoom,
		x: clamp(camera.x, -limit(bounds.width), limit(bounds.width)),
		y: clamp(camera.y, -limit(bounds.height), limit(bounds.height)),
	};
}

/** Anchor is measured in world units relative to the fitted board's center. */
export function zoomCamera(
	bounds: MapBounds,
	camera: Camera,
	factor: number,
	anchor: Point,
	limits?: ZoomLimits,
): Camera {
	const zoom = clampZoom(camera.zoom * factor, limits);
	const ratio = camera.zoom / zoom;
	return constrainCamera(
		bounds,
		{
			zoom,
			x: anchor.x + (camera.x - anchor.x) * ratio,
			y: anchor.y + (camera.y - anchor.y) * ratio,
		},
		limits,
	);
}

/** Accumulate wheel input while anchoring against the currently visible camera. */
export function wheelZoomCamera(
	bounds: MapBounds,
	visible: Camera,
	pending: Camera,
	factor: number,
	anchor: Point,
	limits?: ZoomLimits,
): Camera {
	const reversing = (pending.zoom - visible.zoom) * (factor - 1) < 0;
	const requestedZoom = (reversing ? visible.zoom : pending.zoom) * factor;
	return zoomCamera(
		bounds,
		visible,
		requestedZoom / visible.zoom,
		anchor,
		limits,
	);
}

/** Frame-rate independent smoothing in viewBox space preserving shared anchor. */
export function approachCamera(
	from: Camera,
	to: Camera,
	elapsed: number,
	response: number,
): Camera {
	const amount = 1 - Math.exp(-Math.max(0, elapsed) / response);
	return {
		x: from.x + (to.x - from.x) * amount,
		y: from.y + (to.y - from.y) * amount,
		zoom: 1 / (1 / from.zoom + (1 / to.zoom - 1 / from.zoom) * amount),
	};
}

export function isFitCamera(bounds: MapBounds, camera: Camera): boolean {
	return (
		Math.abs(camera.zoom - 1) < 0.001 &&
		Math.abs(camera.x) < Math.max(1e-6, bounds.width) * 0.0001 &&
		Math.abs(camera.y) < Math.max(1e-6, bounds.height) * 0.0001
	);
}
