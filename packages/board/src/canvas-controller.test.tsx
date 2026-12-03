// @vitest-environment happy-dom

import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	attachBoardGestures,
	type BoardGestureHandle,
	CameraBridge,
	CanvasBoardController,
	createAnnotationStore,
	createHudStore,
	resizeCanvasForDpr,
	ViewportController,
} from './canvas.js';
import {
	CameraBridgeProvider,
	useAnnotations,
	useCameraDragging,
	useCameraFit,
	useCameraReady,
	useCameraZoom,
	useHudStore,
} from './react.js';

const cleanups: (() => Promise<void>)[] = [];
async function render(element: ReactNode) {
	(
		globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
	).IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement('div');
	document.body.appendChild(container);
	const root = createRoot(container);
	await act(async () => root.render(element));
	cleanups.push(async () => {
		await act(async () => root.unmount());
		container.remove();
	});
	return container;
}

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('@bame/board controller gaps, CanvasBoardController, and React hooks', () => {
	it('handles reducedMotion, animateTo, animateWheelZoom, zoomBy, and focusWorldPoint in ViewportController', () => {
		const vc = new ViewportController({
			bounds: { x: 0, y: 0, width: 400, height: 200 },
			viewport: { width: 800, height: 400 },
		});

		vc.animateZoomBy(2);
		expect(vc.isAnimating()).toBe(true);
		expect(vc.getDestination().zoom).toBe(2);
		expect(vc.getCamera().zoom).toBe(1);

		expect(vc.stepAnimation(16)).toBe(true);
		expect(vc.getCamera().zoom).toBeGreaterThan(1);

		// Enabling reduced motion snaps immediately to destination
		vc.setReducedMotion(true);
		expect(vc.isAnimating()).toBe(false);
		expect(vc.getCamera().zoom).toBe(2);

		vc.focusWorldPoint({ x: 300, y: 150 }, { minZoom: 3 });
		expect(vc.getCamera().zoom).toBe(3);
		expect(vc.getCamera().x).toBeCloseTo(100);
		expect(vc.getCamera().y).toBeCloseTo(50);

		// World point already inside margin does not pan when minZoom is already satisfied
		const beforeSkip = vc.getCamera();
		vc.focusWorldPoint({ x: 305, y: 152 }, { onlyIfOutsideMarginPx: 30 });
		expect(vc.getDestination()).toEqual(beforeSkip);

		// World point outside margin pans cleanly
		vc.focusWorldPoint(
			{ x: 10, y: 10 },
			{ onlyIfOutsideMarginPx: 30, animate: false },
		);
		expect(vc.getCamera().x).toBeLessThan(beforeSkip.x);

		vc.setReducedMotion(false);
		vc.animateFit();
		expect(vc.isAnimating()).toBe(true);
		vc.zoomBy(1.5);
		expect(vc.isAnimating()).toBe(false);
		expect(vc.getCamera().zoom).toBeCloseTo(4.5);
	});

	it('supports touch long-press, contextmenu suppression, and beginExternalPan in attachBoardGestures', () => {
		vi.useFakeTimers();
		const host = document.createElement('div');
		document.body.appendChild(host);
		vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
			left: 0,
			top: 0,
			right: 400,
			bottom: 400,
			width: 400,
			height: 400,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		});

		const controller = new ViewportController({
			bounds: { x: 0, y: 0, width: 200, height: 200 },
			viewport: { width: 400, height: 400 },
		});
		const onLongPress = vi.fn();
		const onContextMenu = vi.fn();
		const onTap = vi.fn();
		const onPointerDown = vi.fn();
		const onPointerUp = vi.fn();
		let handle: BoardGestureHandle | undefined;

		const detach = attachBoardGestures(host, {
			getCamera: () => controller.getCamera(),
			getBounds: () => controller.getBounds(),
			getProjection: () => controller.getProjection(),
			applyCamera: (next) => controller.setCamera(next),
			longPressMs: 400,
			shouldClaimPointerDown: (_e, pt) => pt.x >= 10,
			onPointerDown,
			onPointerUp,
			onLongPress,
			onContextMenu,
			onTap,
			onAttach: (h) => {
				handle = h;
			},
		});

		// Unclaimed press does not fire onPointerDown
		host.dispatchEvent(
			new PointerEvent('pointerdown', {
				pointerId: 9,
				pointerType: 'mouse',
				button: 0,
				clientX: 4,
				clientY: 4,
			}),
		);
		expect(onPointerDown).not.toHaveBeenCalled();

		host.dispatchEvent(
			new PointerEvent('pointerdown', {
				pointerId: 10,
				pointerType: 'touch',
				button: 0,
				clientX: 120,
				clientY: 80,
			}),
		);
		vi.advanceTimersByTime(400);
		expect(onLongPress).toHaveBeenCalledTimes(1);
		expect(onLongPress.mock.calls[0][0]).toEqual({ x: 120, y: 80 });

		host.dispatchEvent(
			new PointerEvent('pointerup', {
				pointerId: 10,
				pointerType: 'touch',
				clientX: 120,
				clientY: 80,
			}),
		);
		expect(onTap).not.toHaveBeenCalled();

		const suppressedCtx = new MouseEvent('contextmenu', { cancelable: true });
		host.dispatchEvent(suppressedCtx);
		expect(suppressedCtx.defaultPrevented).toBe(true);
		expect(onContextMenu).not.toHaveBeenCalled();

		vi.advanceTimersByTime(150);
		host.dispatchEvent(
			new MouseEvent('contextmenu', {
				cancelable: true,
				clientX: 50,
				clientY: 60,
			}),
		);
		expect(onContextMenu).toHaveBeenCalledTimes(1);
		expect(onContextMenu.mock.calls[0][0]).toEqual({ x: 50, y: 60 });

		const externalTap = vi.fn();
		handle?.beginExternalPan(
			new PointerEvent('pointerdown', {
				pointerId: 11,
				pointerType: 'mouse',
				button: 0,
				clientX: 100,
				clientY: 100,
			}),
			externalTap,
		);
		host.dispatchEvent(
			new PointerEvent('pointerup', {
				pointerId: 11,
				pointerType: 'mouse',
				clientX: 101,
				clientY: 100,
			}),
		);
		expect(externalTap).toHaveBeenCalledTimes(1);

		detach();
		host.remove();
	});

	it('CanvasBoardController tracks DPR changes, sizes canvases, pauses when hidden, and syncs CameraBridge', () => {
		let nextFrame: FrameRequestCallback = () => {};
		const requestFrame = vi.fn((cb: FrameRequestCallback) => {
			nextFrame = cb;
			return 1;
		});
		const cancelFrame = vi.fn();

		const host = document.createElement('div');
		const canvas = document.createElement('canvas');
		document.body.appendChild(host);
		vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
			left: 0,
			top: 0,
			right: 300,
			bottom: 200,
			width: 300,
			height: 200,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		});

		const bridge = new CameraBridge();
		const onDraw = vi.fn().mockReturnValue(false);
		const onResize = vi.fn();
		const onCameraChange = vi.fn();

		Object.defineProperty(window, 'devicePixelRatio', {
			configurable: true,
			value: 2,
		});

		const runtime = new CanvasBoardController({
			host,
			canvases: [canvas],
			bounds: { x: 0, y: 0, width: 300, height: 200 },
			cameraBridge: bridge,
			cursor: 'grab',
			onDraw,
			onResize,
			onCameraChange,
			requestFrame,
			cancelFrame,
		});

		expect(runtime.getCursor()).toBe('grab');
		runtime.setCursor('pointer');
		expect(runtime.getCursor()).toBe('pointer');
		expect(onCameraChange).toHaveBeenCalled();

		expect(canvas.width).toBe(600);
		expect(canvas.height).toBe(400);
		expect(bridge.getReady()).toBe(true);
		expect(bridge.getFit()).toBe(true);
		expect(bridge.worldToScreen({ x: 150, y: 100 })).toEqual({
			x: 150,
			y: 100,
		});

		nextFrame(16);
		expect(onDraw).toHaveBeenCalledTimes(1);

		// Simulate DPR drift without media-query notification
		Object.defineProperty(window, 'devicePixelRatio', {
			configurable: true,
			value: 3,
		});
		runtime.invalidate();
		nextFrame(32);
		expect(canvas.width).toBe(900);
		expect(canvas.height).toBe(600);
		expect(onDraw).toHaveBeenCalledTimes(2);

		bridge.zoom(2);
		expect(bridge.getZoom()).toBe(2);
		nextFrame(48);
		expect(bridge.getFit()).toBe(false);
		expect(onDraw).toHaveBeenCalledTimes(3);

		// Visibility hidden stops frame loop and prevents drawing; becoming visible invalidates
		Object.defineProperty(document, 'hidden', {
			configurable: true,
			value: true,
		});
		document.dispatchEvent(new Event('visibilitychange'));
		nextFrame(64);
		expect(onDraw).toHaveBeenCalledTimes(3);

		Object.defineProperty(document, 'hidden', {
			configurable: true,
			value: false,
		});
		document.dispatchEvent(new Event('visibilitychange'));
		nextFrame(80);
		expect(onDraw).toHaveBeenCalledTimes(4);

		expect(resizeCanvasForDpr(canvas, { width: 300, height: 200 }, 3)).toBe(
			false,
		);

		runtime.dispose();
		expect(bridge.getReady()).toBe(false);
		host.remove();
	});

	it('uses a host-provided reduced-motion source instead of the OS media query', () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
			left: 0,
			top: 0,
			right: 200,
			bottom: 200,
			width: 200,
			height: 200,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		});
		let reduced = true;
		let notify: () => void = () => {};
		const unsubscribe = vi.fn();
		const onPreferencesChange = vi.fn();
		const runtime = new CanvasBoardController({
			host,
			bounds: { x: 0, y: 0, width: 200, height: 200 },
			motion: {
				isReduced: () => reduced,
				subscribe: (listener) => {
					notify = listener;
					return unsubscribe;
				},
			},
			onPreferencesChange,
			onDraw: () => false,
			requestFrame: () => 1,
			cancelFrame: () => {},
		});

		expect(runtime.viewport.getReducedMotion()).toBe(true);
		reduced = false;
		notify();
		expect(runtime.viewport.getReducedMotion()).toBe(false);
		expect(onPreferencesChange).toHaveBeenLastCalledWith(
			expect.objectContaining({ reducedMotion: false }),
		);

		runtime.dispose();
		expect(unsubscribe).toHaveBeenCalledOnce();
		host.remove();
	});

	it('React hooks in @bame/board/react reflect CameraBridge, HudStore, and AnnotationStore updates', async () => {
		const bridge = new CameraBridge();
		const hud = createHudStore({ tool: 'inspect', selectedCount: 0 });
		const annotationStore = createAnnotationStore({ storage: null });
		annotationStore.setAtLocation('g1', '0,0', 'marker');

		let renders = 0;
		function HudProbe() {
			renders++;
			const ready = useCameraReady();
			const fit = useCameraFit();
			const zoom = useCameraZoom();
			const dragging = useCameraDragging();
			const tool = useHudStore(hud, (s) => s.tool);
			const annotations = useAnnotations(annotationStore, 'g1');
			return (
				<div
					data-tool={tool}
					data-ready={String(ready)}
					data-fit={String(fit)}
					data-zoom={String(zoom)}
					data-dragging={String(dragging)}
					data-annotations={String(annotations.length)}
				/>
			);
		}

		const container = await render(
			<CameraBridgeProvider bridge={bridge}>
				<HudProbe />
			</CameraBridgeProvider>,
		);

		const probe = container.firstElementChild as HTMLElement;
		expect(probe.dataset.tool).toBe('inspect');
		expect(probe.dataset.annotations).toBe('1');
		const baselineRenders = renders;

		// Updating unselected HUD slice does not re-render HudProbe
		await act(async () => {
			hud.setState({ selectedCount: 3 });
		});
		expect(renders).toBe(baselineRenders);

		await act(async () => {
			hud.setState({ tool: 'build' });
			bridge.setZoom(1.5);
			bridge.setFit(false);
			annotationStore.add('g1', { location: '1,0', kind: 'route' });
		});
		expect(probe.dataset.tool).toBe('build');
		expect(probe.dataset.zoom).toBe('1.5');
		expect(probe.dataset.fit).toBe('false');
		expect(probe.dataset.annotations).toBe('2');
	});
});
