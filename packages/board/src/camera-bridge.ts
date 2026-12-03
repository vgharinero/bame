import type { Point } from './camera.js';
import type { FocusPointOptions } from './controller.js';

export interface CameraControlHandle {
	fit: () => void;
	zoom: (factor: number, screenPoint?: Point) => void;
	panFrom?: (event: PointerEvent, onTap?: () => void) => void;
	focusWorldPoint?: (point: Point, options?: FocusPointOptions) => void;
	worldToScreen?: (point: Point) => Point | null;
	screenToWorld?: (point: Point) => Point | null;
}

/**
 * Pure external camera and world-targeting bridge. Camera frames update `fit`,
 * `zoom`, and `dragging` only when values change, avoiding React re-renders
 * during pan/zoom gestures.
 */
export class CameraBridge {
	private handle?: CameraControlHandle;
	private cameraFit = true;
	private cameraZoom = 1;
	private dragging = false;
	private listeners = new Set<() => void>();

	getReady = (): boolean => Boolean(this.handle);
	getFit = (): boolean => this.cameraFit;
	getZoom = (): number => this.cameraZoom;
	getDragging = (): boolean => this.dragging;

	setFit = (fit: boolean): void => {
		if (fit === this.cameraFit) return;
		this.cameraFit = fit;
		this.notify();
	};

	setZoom = (zoom: number): void => {
		if (zoom === this.cameraZoom) return;
		this.cameraZoom = zoom;
		this.notify();
	};

	setDragging = (dragging: boolean): void => {
		if (dragging === this.dragging) return;
		this.dragging = dragging;
		this.notify();
	};

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private notify(): void {
		for (const listener of this.listeners) listener();
	}

	register(handle: CameraControlHandle): () => void {
		this.handle = handle;
		this.cameraFit = true;
		this.cameraZoom = 1;
		this.notify();
		return () => {
			if (this.handle === handle) {
				this.handle = undefined;
				this.dragging = false;
				this.notify();
			}
		};
	}

	fit = (): void => {
		this.handle?.fit();
	};

	zoom = (factor: number, screenPoint?: Point): void => {
		this.handle?.zoom(factor, screenPoint);
	};

	panFrom = (event: PointerEvent, onTap?: () => void): void => {
		this.handle?.panFrom?.(event, onTap);
	};

	focusWorldPoint = (point: Point, options?: FocusPointOptions): void => {
		this.handle?.focusWorldPoint?.(point, options);
	};

	worldToScreen = (point: Point): Point | null =>
		this.handle?.worldToScreen?.(point) ?? null;

	screenToWorld = (point: Point): Point | null =>
		this.handle?.screenToWorld?.(point) ?? null;
}
