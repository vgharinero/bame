import {
	type CSSProperties,
	type ReactNode,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from 'react';
import type {
	Camera,
	MapBounds,
	Point,
	Projection,
	ZoomLimits,
} from './camera.js';
import { ViewportController } from './controller.js';
import { attachBoardGestures, type WheelZoomMode } from './gestures.js';

export interface MapViewportProps {
	bounds: MapBounds;
	limits?: ZoomLimits;
	panEnabled?: boolean;
	zoomEnabled?: boolean;
	pinchEnabled?: boolean;
	wheelZoom?: WheelZoomMode;
	keyboard?: boolean;
	fitOnDoubleClick?: boolean;
	dragThresholdPx?: number;
	controllerRef?: RefObject<ViewportController | null>;
	/** Return `false` to let child game interactions claim a pointer press without navigation capture. */
	shouldClaimPointerDown?: (event: PointerEvent, localPoint: Point) => boolean;
	onCameraChange?: (camera: Camera, projection: Projection) => void;
	/** Optional overlay rendered above transformed content using live `projection`. */
	renderOverlay?: (ctx: {
		camera: Camera;
		projection: Projection;
		controller: ViewportController;
	}) => ReactNode;
	className?: string;
	style?: CSSProperties;
	ariaLabel?: string;
	children: ReactNode;
}

/**
 * Convenience DOM/SVG wrapper powered by `@bame/ui-board`'s shared fit-relative
 * `ViewportController` and `attachBoardGestures`.
 */
export function MapViewport({
	bounds,
	limits,
	panEnabled = true,
	zoomEnabled = true,
	pinchEnabled = true,
	wheelZoom = 'always',
	keyboard = true,
	fitOnDoubleClick = true,
	dragThresholdPx = 6,
	controllerRef,
	shouldClaimPointerDown,
	onCameraChange,
	renderOverlay,
	className,
	style,
	ariaLabel = 'Board viewport',
	children,
}: MapViewportProps) {
	const hostRef = useRef<HTMLDivElement>(null);
	const onCameraChangeRef = useRef(onCameraChange);
	onCameraChangeRef.current = onCameraChange;
	const shouldClaimRef = useRef(shouldClaimPointerDown);
	shouldClaimRef.current = shouldClaimPointerDown;

	const internalController = useRef<ViewportController | null>(null);
	if (!internalController.current) {
		internalController.current = new ViewportController({
			bounds,
			limits,
		});
	}
	const controller = internalController.current;

	const [snapshot, setSnapshot] = useState(() => ({
		camera: controller.getCamera(),
		projection: controller.getProjection(),
	}));
	const [dragging, setDragging] = useState(false);

	useEffect(() => {
		if (controllerRef) {
			controllerRef.current = controller;
		}
		return () => {
			if (controllerRef?.current === controller) {
				controllerRef.current = null;
			}
		};
	}, [controller, controllerRef]);

	useEffect(() => {
		const unsubscribe = controller.subscribe((camera, projection) => {
			setSnapshot({ camera, projection });
			onCameraChangeRef.current?.(camera, projection);
		});
		return unsubscribe;
	}, [controller]);

	useEffect(() => {
		controller.setBounds(bounds);
	}, [controller, bounds]);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const syncSize = () => {
			const rect = host.getBoundingClientRect();
			if (rect.width > 0 && rect.height > 0) {
				controller.setViewportSize({ width: rect.width, height: rect.height });
			}
		};
		syncSize();
		const observer =
			typeof ResizeObserver !== 'undefined'
				? new ResizeObserver(syncSize)
				: null;
		observer?.observe(host);

		const detachGestures = attachBoardGestures(host, {
			getCamera: () => controller.getCamera(),
			getBounds: () => controller.getBounds(),
			getProjection: () => controller.getProjection(),
			applyCamera: (next) => controller.setCamera(next),
			limits,
			pan: panEnabled,
			zoom: zoomEnabled,
			pinch: pinchEnabled,
			wheelZoom,
			keyboard,
			dragThresholdPx,
			shouldClaimPointerDown: (event, localPoint) =>
				shouldClaimRef.current?.(event, localPoint) ?? true,
			onGestureStateChange: setDragging,
		});

		return () => {
			detachGestures();
			observer?.disconnect();
		};
	}, [
		controller,
		limits,
		panEnabled,
		zoomEnabled,
		pinchEnabled,
		wheelZoom,
		keyboard,
		dragThresholdPx,
	]);

	return (
		<div
			ref={hostRef}
			role="application"
			aria-label={ariaLabel}
			tabIndex={keyboard ? 0 : undefined}
			className={className}
			data-dragging={dragging ? 'true' : undefined}
			style={{
				position: 'relative',
				overflow: 'hidden',
				touchAction: 'none',
				...style,
			}}
			onDoubleClick={
				fitOnDoubleClick && zoomEnabled
					? (event) => {
							if (
								event.defaultPrevented ||
								(event.target instanceof Element &&
									event.target.closest(
										'button, a, input, select, textarea, [role="button"]',
									))
							) {
								return;
							}
							controller.fit();
						}
					: undefined
			}
		>
			<div
				style={{
					position: 'absolute',
					left: 0,
					top: 0,
					transformOrigin: '0 0',
					transform: `translate(${snapshot.projection.x}px, ${snapshot.projection.y}px) scale(${snapshot.projection.scale})`,
				}}
			>
				{children}
			</div>
			{renderOverlay?.({
				camera: snapshot.camera,
				projection: snapshot.projection,
				controller,
			})}
		</div>
	);
}
