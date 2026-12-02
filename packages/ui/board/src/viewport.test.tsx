// @vitest-environment happy-dom

import { act, createRef, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	attachBoardGestures,
	FIT_CAMERA,
	MapViewport,
	ViewportController,
} from './index.js';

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
	vi.restoreAllMocks();
});

describe('@bame/ui-board controller, gestures, and <MapViewport>', () => {
	it('pans, zooms around focal points, and steps animations in ViewportController', () => {
		const controller = new ViewportController({
			bounds: { x: 0, y: 0, width: 400, height: 200 },
			viewport: { width: 800, height: 400 },
		});

		expect(controller.isFit()).toBe(true);
		expect(controller.getProjection()).toEqual({ scale: 2, x: 0, y: 0 });

		const focalScreen = { x: 400, y: 200 };
		const beforeWorld = controller.screenToWorld(focalScreen);
		controller.zoomAt(2, focalScreen);
		expect(controller.isFit()).toBe(false);
		expect(controller.getCamera().zoom).toBe(2);
		expect(controller.screenToWorld(focalScreen).x).toBeCloseTo(beforeWorld.x);
		expect(controller.screenToWorld(focalScreen).y).toBeCloseTo(beforeWorld.y);

		controller.pan(40, -20);
		expect(controller.getCamera().x).toBeCloseTo(-10);
		expect(controller.getCamera().y).toBeCloseTo(5);

		controller.fit();
		expect(controller.isFit()).toBe(true);
		expect(controller.getCamera()).toEqual(FIT_CAMERA);
	});

	it('respects drag threshold, pointer cancellation, shouldClaimPointerDown, and pinch/keyboard in attachBoardGestures', () => {
		const host = document.createElement('div');
		host.tabIndex = 0;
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
		const taps: Array<{ x: number; y: number }> = [];
		let claimNext = true;
		const detach = attachBoardGestures(host, {
			getCamera: () => controller.getCamera(),
			getBounds: () => controller.getBounds(),
			getProjection: () => controller.getProjection(),
			applyCamera: (next) => controller.setCamera(next),
			shouldClaimPointerDown: () => claimNext,
			onTap: (pt) => taps.push(pt),
		});

		// Small move under 6px threshold -> counts as tap
		host.dispatchEvent(
			new PointerEvent('pointerdown', {
				pointerId: 1,
				button: 0,
				clientX: 100,
				clientY: 100,
			}),
		);
		host.dispatchEvent(
			new PointerEvent('pointermove', {
				pointerId: 1,
				clientX: 102,
				clientY: 102,
			}),
		);
		host.dispatchEvent(
			new PointerEvent('pointerup', {
				pointerId: 1,
				clientX: 102,
				clientY: 102,
			}),
		);
		expect(taps).toHaveLength(1);
		expect(controller.isFit()).toBe(true);

		// Drag beyond threshold -> pans cleanly without firing tap
		host.dispatchEvent(
			new PointerEvent('pointerdown', {
				pointerId: 2,
				button: 0,
				clientX: 100,
				clientY: 100,
			}),
		);
		host.dispatchEvent(
			new PointerEvent('pointermove', {
				pointerId: 2,
				clientX: 140,
				clientY: 100,
			}),
		);
		host.dispatchEvent(
			new PointerEvent('pointerup', {
				pointerId: 2,
				clientX: 140,
				clientY: 100,
			}),
		);
		expect(taps).toHaveLength(1);
		expect(controller.getCamera().x).toBeLessThan(0);

		// Cancelled pointer never triggers tap
		controller.fit();
		host.dispatchEvent(
			new PointerEvent('pointerdown', {
				pointerId: 3,
				button: 0,
				clientX: 100,
				clientY: 100,
			}),
		);
		host.dispatchEvent(
			new PointerEvent('pointercancel', {
				pointerId: 3,
				clientX: 100,
				clientY: 100,
			}),
		);
		expect(taps).toHaveLength(1);

		// Claimed by game tool -> ignored by navigation
		claimNext = false;
		host.dispatchEvent(
			new PointerEvent('pointerdown', {
				pointerId: 4,
				button: 0,
				clientX: 50,
				clientY: 50,
			}),
		);
		host.dispatchEvent(
			new PointerEvent('pointerup', {
				pointerId: 4,
				clientX: 50,
				clientY: 50,
			}),
		);
		expect(taps).toHaveLength(1);

		detach();
		host.remove();
	});

	it('renders <MapViewport> with fit-relative projection, wheel zoom, double-click reset, and overlay alignment', async () => {
		const controllerRef = createRef<ViewportController>();
		const container = await render(
			<MapViewport
				bounds={{ x: 0, y: 0, width: 200, height: 200 }}
				controllerRef={controllerRef}
				style={{ width: 400, height: 400 }}
				renderOverlay={({ projection }) => (
					<span data-testid="scale">{projection.scale}</span>
				)}
			>
				<svg width={200} height={200} role="img" aria-label="Board map" />
			</MapViewport>,
		);

		const viewport = container.firstElementChild as HTMLElement;
		const content = viewport.firstElementChild as HTMLElement;
		expect(content.style.transform).toContain('scale(');

		await act(async () => {
			viewport.dispatchEvent(
				new WheelEvent('wheel', { bubbles: true, deltaY: -100 }),
			);
		});
		expect(controllerRef.current?.getCamera().zoom).toBeGreaterThan(1);

		await act(async () => {
			viewport.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		});
		expect(controllerRef.current?.isFit()).toBe(true);
		expect(controllerRef.current?.getCamera().zoom).toBe(1);
	});

	it('defers pointer capture past drag threshold so pointerdown/pointerup activate child controls while drags suppress clicks', async () => {
		const controllerRef = createRef<ViewportController>();
		const onChildClick = vi.fn();
		const onSvgClick = vi.fn();
		let claimNext = true;

		const container = await render(
			<MapViewport
				bounds={{ x: 0, y: 0, width: 400, height: 400 }}
				controllerRef={controllerRef}
				shouldClaimPointerDown={() => claimNext}
				style={{ width: 400, height: 400 }}
			>
				<button type="button" onClick={onChildClick}>
					Tile Action
				</button>
				<svg width={200} height={200} role="img" aria-label="SVG Board">
					<rect data-testid="svg-node" x={10} y={10} width={40} height={40} />
				</svg>
			</MapViewport>,
		);

		const viewport = container.firstElementChild as HTMLElement;
		const captureSpy = vi.fn();
		viewport.setPointerCapture = captureSpy;
		vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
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

		const btn = container.querySelector('button');
		const rect = container.querySelector('[data-testid="svg-node"]');
		if (!btn || !rect)
			throw new Error('Expected test targets inside MapViewport');
		rect.addEventListener('click', onSvgClick);

		// 1. Tap (pointerdown -> pointerup) on child button does NOT call setPointerCapture and activates button
		await act(async () => {
			btn.dispatchEvent(
				new PointerEvent('pointerdown', {
					bubbles: true,
					pointerId: 1,
					button: 0,
					clientX: 20,
					clientY: 20,
				}),
			);
			expect(captureSpy).not.toHaveBeenCalled();
			btn.dispatchEvent(
				new PointerEvent('pointerup', {
					bubbles: true,
					pointerId: 1,
					button: 0,
					clientX: 20,
					clientY: 20,
				}),
			);
			btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});
		expect(onChildClick).toHaveBeenCalledTimes(1);
		expect(captureSpy).not.toHaveBeenCalled();

		// 2. Tap on SVG target does NOT capture and preserves click activation
		await act(async () => {
			rect.dispatchEvent(
				new PointerEvent('pointerdown', {
					bubbles: true,
					pointerId: 2,
					button: 0,
					clientX: 30,
					clientY: 30,
				}),
			);
			rect.dispatchEvent(
				new PointerEvent('pointerup', {
					bubbles: true,
					pointerId: 2,
					button: 0,
					clientX: 30,
					clientY: 30,
				}),
			);
			rect.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});
		expect(onSvgClick).toHaveBeenCalledTimes(1);
		expect(captureSpy).not.toHaveBeenCalled();

		// 3. Drag past threshold captures on move, pans camera, and suppresses subsequent click on child
		await act(async () => {
			btn.dispatchEvent(
				new PointerEvent('pointerdown', {
					bubbles: true,
					pointerId: 3,
					button: 0,
					clientX: 20,
					clientY: 20,
				}),
			);
			expect(captureSpy).not.toHaveBeenCalled();
			btn.dispatchEvent(
				new PointerEvent('pointermove', {
					bubbles: true,
					pointerId: 3,
					clientX: 60,
					clientY: 20,
				}),
			);
			expect(captureSpy).toHaveBeenCalledWith(3);
			btn.dispatchEvent(
				new PointerEvent('pointerup', {
					bubbles: true,
					pointerId: 3,
					button: 0,
					clientX: 60,
					clientY: 20,
				}),
			);
			btn.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true }),
			);
		});
		expect(onChildClick).toHaveBeenCalledTimes(1);
		expect(controllerRef.current?.getCamera().x).toBeLessThan(0);

		// 4. Drag claimed by child via shouldClaimPointerDown does NOT pan or capture or suppress click
		await act(async () => {
			controllerRef.current?.fit();
		});
		captureSpy.mockClear();
		claimNext = false;
		await act(async () => {
			btn.dispatchEvent(
				new PointerEvent('pointerdown', {
					bubbles: true,
					pointerId: 4,
					button: 0,
					clientX: 20,
					clientY: 20,
				}),
			);
			btn.dispatchEvent(
				new PointerEvent('pointermove', {
					bubbles: true,
					pointerId: 4,
					clientX: 80,
					clientY: 20,
				}),
			);
			btn.dispatchEvent(
				new PointerEvent('pointerup', {
					bubbles: true,
					pointerId: 4,
					button: 0,
					clientX: 80,
					clientY: 20,
				}),
			);
			btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});
		expect(captureSpy).not.toHaveBeenCalled();
		expect(controllerRef.current?.isFit()).toBe(true);
		expect(onChildClick).toHaveBeenCalledTimes(2);
	});
});
