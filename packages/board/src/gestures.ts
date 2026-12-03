import {
	anchorFromScreen,
	type Camera,
	constrainCamera,
	FIT_CAMERA,
	type MapBounds,
	type Point,
	type Projection,
	wheelZoomCamera,
	type ZoomLimits,
	zoomCamera,
} from './camera.js';

export type WheelZoomMode = 'always' | 'modifier' | false;

interface Contact extends Point {
	startX: number;
	startY: number;
	pointerType: string;
	captured: boolean;
}

export interface BoardGestureHandle {
	/** Initiate board panning from an external pointerdown (e.g. a HUD piece), preserving tap if released without dragging. */
	beginExternalPan: (event: PointerEvent, onTap?: () => void) => void;
}

/** Compute next camera from two-touch pinch + pan contact delta. */
export function applyPinchPanGesture(
	bounds: MapBounds,
	camera: Camera,
	projection: Projection,
	beforeContacts: readonly Point[],
	afterContacts: readonly Point[],
	limits?: ZoomLimits,
): Camera {
	if (beforeContacts.length === 0 || afterContacts.length === 0) return camera;
	const centroid = (pts: readonly Point[]): Point => ({
		x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
		y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
	});
	const oldCenter = centroid(beforeContacts);
	const newCenter = centroid(afterContacts);
	const anchor = anchorFromScreen(bounds, projection, oldCenter);

	let nextCamera = camera;
	if (beforeContacts.length >= 2 && afterContacts.length >= 2) {
		const span = (pts: readonly Point[]) =>
			Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
		const prevDist = span(beforeContacts);
		const nextDist = span(afterContacts);
		if (prevDist > 0 && nextDist > 0) {
			nextCamera = zoomCamera(
				bounds,
				nextCamera,
				nextDist / prevDist,
				anchor,
				limits,
			);
		}
	}

	const newScale =
		projection.scale * (camera.zoom ? nextCamera.zoom / camera.zoom : 1);
	if (!newScale) return nextCamera;
	return constrainCamera(
		bounds,
		{
			...nextCamera,
			x: nextCamera.x - (newCenter.x - oldCenter.x) / newScale,
			y: nextCamera.y - (newCenter.y - oldCenter.y) / newScale,
		},
		limits,
	);
}

/** Convert a DOM `WheelEvent` delta into a smooth multiplicative zoom factor. */
export function wheelZoomFactor(
	event: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
	viewportHeight: number,
): number {
	const delta =
		event.deltaY *
		(event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportHeight : 1);
	return Math.exp(-Math.max(-100, Math.min(100, delta)) * 0.002);
}

/** Resolve keyboard navigation delta (`Arrow*`, `+`/`=`, `-`, `Home`) or `null`. */
export function resolveKeyboardCameraAction(
	key: string,
	bounds: MapBounds,
	visible: Camera,
	destination: Camera,
	limits?: ZoomLimits,
): Camera | null {
	const step = (bounds.width / destination.zoom) * 0.08;
	const directions: Record<string, Point> = {
		ArrowLeft: { x: -step, y: 0 },
		ArrowRight: { x: step, y: 0 },
		ArrowUp: { x: 0, y: -step },
		ArrowDown: { x: 0, y: step },
	};
	const dir = directions[key];
	if (dir) {
		return constrainCamera(
			bounds,
			{
				...destination,
				x: destination.x + dir.x,
				y: destination.y + dir.y,
			},
			limits,
		);
	}
	if (key === '+' || key === '=' || key === '-') {
		return wheelZoomCamera(
			bounds,
			visible,
			destination,
			key === '-' ? 0.8 : 1.25,
			visible,
			limits,
		);
	}
	if (key === 'Home') {
		return { ...FIT_CAMERA };
	}
	return null;
}

export interface BoardGestureOptions {
	getCamera: () => Camera;
	getBounds: () => MapBounds;
	getProjection: () => Projection;
	applyCamera: (next: Camera) => void;
	/** Optional wheel-specific handler (e.g. animated zoom destination); defaults to `applyCamera`. */
	applyWheelZoom?: (factor: number, localPoint: Point) => void;
	/** Optional keyboard-specific handler; defaults to `applyCamera`. */
	applyKeyboardAction?: (key: string, next: Camera) => void;
	limits?: ZoomLimits;
	pan?: boolean;
	zoom?: boolean;
	pinch?: boolean;
	wheelZoom?: WheelZoomMode;
	keyboard?: boolean;
	dragThresholdPx?: number;
	longPressMs?: number;
	/** Return `false` if game logic (e.g. piece drag or tool mode) claims this press. */
	shouldClaimPointerDown?: (event: PointerEvent, localPoint: Point) => boolean;
	/** Invoked after `shouldClaimPointerDown` accepts the press. */
	onPointerDown?: (localPoint: Point, event: PointerEvent) => void;
	/** Invoked on `pointerup` for an active tracked contact. */
	onPointerUp?: (localPoint: Point, event: PointerEvent) => void;
	onGestureStateChange?: (dragging: boolean) => void;
	onTap?: (localPoint: Point, event: PointerEvent) => void;
	onHover?: (localPoint: Point | null, event?: PointerEvent) => void;
	onLongPress?: (localPoint: Point, event: PointerEvent) => void;
	onContextMenu?: (localPoint: Point, event: MouseEvent) => void;
	onAttach?: (handle: BoardGestureHandle) => void;
}

/**
 * Attach normalized drag/pinch/wheel/keyboard/long-press/context-menu navigation
 * gestures to a host element.
 */
export function attachBoardGestures(
	host: HTMLElement,
	options: BoardGestureOptions,
): () => void {
	const panEnabled = options.pan ?? true;
	const zoomEnabled = options.zoom ?? true;
	const pinchEnabled = options.pinch ?? true;
	const wheelMode = zoomEnabled ? (options.wheelZoom ?? 'always') : false;
	const keyboardEnabled = options.keyboard ?? true;
	const threshold = options.dragThresholdPx ?? 6;
	const longPressMs = options.longPressMs ?? 450;

	const contacts = new Map<number, Contact>();
	const seenEvents = new WeakSet<Event>();
	const win = host.ownerDocument.defaultView;
	let gesture = false;
	let suppressClick = false;
	let longPressFired = false;
	let clearSuppressTimer: ReturnType<typeof setTimeout> | null = null;
	let longPressTimer: ReturnType<typeof setTimeout> | null = null;
	let longPressResetTimer: ReturnType<typeof setTimeout> | null = null;
	let externalPan: { pointerId: number; onTap?: () => void } | null = null;

	const cancelSuppressTimer = () => {
		if (clearSuppressTimer !== null) {
			clearTimeout(clearSuppressTimer);
			clearSuppressTimer = null;
		}
	};

	const clearLongPressTimer = () => {
		if (longPressTimer !== null) {
			clearTimeout(longPressTimer);
			longPressTimer = null;
		}
	};

	const clearLongPressResetTimer = () => {
		if (longPressResetTimer !== null) {
			clearTimeout(longPressResetTimer);
			longPressResetTimer = null;
		}
	};

	const scheduleClearSuppress = () => {
		cancelSuppressTimer();
		clearSuppressTimer = setTimeout(() => {
			suppressClick = false;
			clearSuppressTimer = null;
		}, 0);
	};

	const captureContact = (pointerId: number, contact: Contact) => {
		if (contact.captured) return;
		contact.captured = true;
		try {
			host.setPointerCapture(pointerId);
		} catch {
			// Synthetic pointer events in DOM test runners may omit active pointer IDs.
		}
	};

	const captureAllContacts = () => {
		for (const [id, contact] of contacts) {
			captureContact(id, contact);
		}
	};

	const local = (event: { clientX: number; clientY: number }): Point => {
		const rect = host.getBoundingClientRect();
		return {
			x: event.clientX - rect.left,
			y: event.clientY - rect.top,
		};
	};

	const startPointer = (event: PointerEvent, skipClaimCheck: boolean) => {
		if (event.button !== 0) return;
		const point = local(event);
		if (
			!skipClaimCheck &&
			options.shouldClaimPointerDown?.(event, point) === false
		) {
			return;
		}

		cancelSuppressTimer();
		clearLongPressTimer();
		clearLongPressResetTimer();
		if (!contacts.size) {
			gesture = false;
			suppressClick = false;
			longPressFired = false;
		}
		contacts.set(event.pointerId, {
			...point,
			startX: point.x,
			startY: point.y,
			pointerType: event.pointerType,
			captured: false,
		});
		options.onPointerDown?.(point, event);
		if (contacts.size > 1 && panEnabled && pinchEnabled) {
			gesture = true;
			suppressClick = true;
			captureAllContacts();
		} else if (
			contacts.size === 1 &&
			event.pointerType !== 'mouse' &&
			options.onLongPress
		) {
			longPressTimer = setTimeout(() => {
				longPressTimer = null;
				if (gesture || contacts.size !== 1) return;
				longPressFired = true;
				suppressClick = true;
				options.onLongPress?.(point, event);
			}, longPressMs);
		}
	};

	const onPointerDown = (event: PointerEvent) => {
		startPointer(event, false);
	};

	const onPointerMove = (event: PointerEvent) => {
		if (seenEvents.has(event)) return;
		seenEvents.add(event);
		const point = local(event);
		const contact = contacts.get(event.pointerId);
		if (!contact) {
			if (event.currentTarget === host) {
				options.onHover?.(event.pointerType === 'mouse' ? point : null, event);
			}
			return;
		}
		if (!panEnabled && !(contacts.size > 1 && pinchEnabled && zoomEnabled)) {
			return;
		}
		if (
			!gesture &&
			Math.hypot(point.x - contact.startX, point.y - contact.startY) < threshold
		) {
			return;
		}
		clearLongPressTimer();
		if (!gesture || contacts.size > 1) {
			options.onGestureStateChange?.(true);
		}
		gesture = true;
		suppressClick = true;
		captureAllContacts();

		const before = [...contacts.values()].slice(0, 2);
		contacts.set(event.pointerId, { ...contact, ...point });
		const after = [...contacts.values()].slice(0, 2);

		const bounds = options.getBounds();
		const current = options.getCamera();
		const projection = options.getProjection();

		const next = applyPinchPanGesture(
			bounds,
			current,
			projection,
			before,
			after,
			options.limits,
		);
		if (before.length === 1 || (pinchEnabled && zoomEnabled)) {
			options.applyCamera(next);
		}
	};

	const onPointerEnd = (event: PointerEvent) => {
		if (seenEvents.has(event)) return;
		seenEvents.add(event);
		const contact = contacts.get(event.pointerId);
		if (!contact) return;
		contacts.delete(event.pointerId);
		clearLongPressTimer();
		const endPoint = local(event);
		if (event.type === 'pointerup') {
			options.onPointerUp?.(endPoint, event);
		}

		const isExternal = externalPan?.pointerId === event.pointerId;
		if (longPressFired) {
			if (!contacts.size) {
				clearLongPressResetTimer();
				longPressResetTimer = setTimeout(() => {
					longPressFired = false;
					longPressResetTimer = null;
				}, 100);
			}
		} else if (event.type === 'pointerup' && !gesture && !contacts.size) {
			if (isExternal) {
				externalPan?.onTap?.();
			} else {
				options.onTap?.(endPoint, event);
			}
		}
		if (isExternal) {
			externalPan = null;
		}
		if (event.type !== 'pointerup') {
			gesture = true;
		}
		if (!contacts.size) {
			if (suppressClick) scheduleClearSuppress();
			gesture = false;
			options.onGestureStateChange?.(false);
		}
	};

	const onClickCapture = (event: MouseEvent) => {
		if (!suppressClick) return;
		suppressClick = false;
		cancelSuppressTimer();
		event.preventDefault();
		event.stopPropagation();
	};

	const onPointerLeave = () => {
		options.onHover?.(null);
	};

	const onContextMenu = (event: MouseEvent) => {
		if (contacts.size > 0 || longPressFired) {
			event.preventDefault();
			return;
		}
		options.onContextMenu?.(local(event), event);
	};

	const onWheel = (event: WheelEvent) => {
		if (!wheelMode) return;
		if (wheelMode === 'modifier' && !event.ctrlKey && !event.metaKey) return;
		event.preventDefault();
		const point = local(event);
		const rect = host.getBoundingClientRect();
		const factor = wheelZoomFactor(event, rect.height || 600);
		if (options.applyWheelZoom) {
			options.applyWheelZoom(factor, point);
			return;
		}
		const bounds = options.getBounds();
		const camera = options.getCamera();
		const projection = options.getProjection();
		const anchor = anchorFromScreen(bounds, projection, point);
		options.applyCamera(
			zoomCamera(bounds, camera, factor, anchor, options.limits),
		);
	};

	const onKeyDown = (event: KeyboardEvent) => {
		if (!keyboardEnabled || event.target !== host) return;
		const bounds = options.getBounds();
		const camera = options.getCamera();
		const next = resolveKeyboardCameraAction(
			event.key,
			bounds,
			camera,
			camera,
			options.limits,
		);
		if (!next) return;
		if (!panEnabled && (next.x !== camera.x || next.y !== camera.y)) {
			if (event.key.startsWith('Arrow')) return;
		}
		if (!zoomEnabled && next.zoom !== camera.zoom) return;
		event.preventDefault();
		if (options.applyKeyboardAction) {
			options.applyKeyboardAction(event.key, next);
		} else {
			options.applyCamera(next);
		}
	};

	options.onAttach?.({
		beginExternalPan: (event, onTap) => {
			if (event.button !== 0) return;
			externalPan = { pointerId: event.pointerId, onTap };
			startPointer(event, true);
		},
	});

	host.addEventListener('pointerdown', onPointerDown);
	host.addEventListener('pointermove', onPointerMove);
	host.addEventListener('pointerup', onPointerEnd);
	host.addEventListener('pointercancel', onPointerEnd);
	host.addEventListener('lostpointercapture', onPointerEnd);
	host.addEventListener('pointerleave', onPointerLeave);
	host.addEventListener('contextmenu', onContextMenu);
	host.addEventListener('click', onClickCapture, true);
	host.addEventListener('wheel', onWheel, { passive: false });
	host.addEventListener('keydown', onKeyDown);
	win?.addEventListener('pointermove', onPointerMove);
	win?.addEventListener('pointerup', onPointerEnd);
	win?.addEventListener('pointercancel', onPointerEnd);

	return () => {
		cancelSuppressTimer();
		clearLongPressTimer();
		clearLongPressResetTimer();
		host.removeEventListener('pointerdown', onPointerDown);
		host.removeEventListener('pointermove', onPointerMove);
		host.removeEventListener('pointerup', onPointerEnd);
		host.removeEventListener('pointercancel', onPointerEnd);
		host.removeEventListener('lostpointercapture', onPointerEnd);
		host.removeEventListener('pointerleave', onPointerLeave);
		host.removeEventListener('contextmenu', onContextMenu);
		host.removeEventListener('click', onClickCapture, true);
		host.removeEventListener('wheel', onWheel);
		host.removeEventListener('keydown', onKeyDown);
		win?.removeEventListener('pointermove', onPointerMove);
		win?.removeEventListener('pointerup', onPointerEnd);
		win?.removeEventListener('pointercancel', onPointerEnd);
	};
}
