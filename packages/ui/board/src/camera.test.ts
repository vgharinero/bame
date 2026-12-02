import { describe, expect, it } from 'vitest';
import {
	approachCamera,
	cameraView,
	constrainCamera,
	FIT_CAMERA,
	MAX_ZOOM,
	MIN_ZOOM,
	projectAnnotations,
	projectCamera,
	screenToWorld,
	wheelZoomCamera,
	worldToScreen,
	zoomCamera,
} from './index.js';

describe('@bame/ui-board camera & annotations', () => {
	const bounds = { x: -30, y: 12, width: 80, height: 10 };

	it('fits small world units (e.g. 8-unit chess/hex map) cleanly inside large viewports with zoom=1', () => {
		const smallBoard = { x: 0, y: 0, width: 8, height: 8 };
		const p = projectCamera(smallBoard, FIT_CAMERA, {
			width: 400,
			height: 400,
		});
		expect(p).toEqual({ scale: 50, x: 0, y: 0 });
		const zoomed = projectCamera(
			smallBoard,
			{ x: 0, y: 0, zoom: 2 },
			{ width: 400, height: 400 },
		);
		expect(zoomed.scale).toBe(100);
	});

	it('round-trips world coordinates through arbitrary letterboxed viewports and zoom levels', () => {
		for (const size of [
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
		]) {
			for (const zoom of [0.5, 1, 1.731, 6]) {
				const camera = { x: 3, y: -1, zoom };
				const projection = projectCamera(bounds, camera, size);
				const point = { x: 22.5, y: 18.1 };
				const roundTrip = screenToWorld(
					projection,
					worldToScreen(projection, point),
				);
				expect(roundTrip.x).toBeCloseTo(point.x);
				expect(roundTrip.y).toBeCloseTo(point.y);
			}
		}
		expect(cameraView(bounds, FIT_CAMERA)).toEqual(bounds);
	});

	it('preserves zoom anchor invariance and enforces min/max zoom limits', () => {
		const before = { x: 3, y: -1, zoom: 1.5 };
		const anchor = { x: 8, y: 2 };
		const after = zoomCamera(bounds, before, 2, anchor);
		expect((anchor.x - after.x) * after.zoom).toBeCloseTo(
			(anchor.x - before.x) * before.zoom,
		);
		expect((anchor.y - after.y) * after.zoom).toBeCloseTo(
			(anchor.y - before.y) * before.zoom,
		);

		const maximum = { x: 2, y: 1, zoom: MAX_ZOOM };
		expect(zoomCamera(bounds, maximum, 10, { x: 5, y: 3 })).toEqual(maximum);
		expect(zoomCamera(bounds, FIT_CAMERA, 0.01, FIT_CAMERA).zoom).toBe(
			MIN_ZOOM,
		);
	});

	it('keeps cursor anchored during animated wheel zoom and constrains pan', () => {
		const visible = { x: 1, y: 0, zoom: 1.2 };
		const pending = { x: -4, y: 1, zoom: 2 };
		const anchor = { x: 3, y: 0.5 };
		const destination = wheelZoomCamera(bounds, visible, pending, 1.1, anchor);
		expect(destination.zoom).toBeCloseTo(2.2);

		let frame = visible;
		for (let i = 0; i < 15; i += 1) {
			frame = approachCamera(frame, destination, 16, 45);
			expect((anchor.x - frame.x) * frame.zoom).toBeCloseTo(
				(anchor.x - visible.x) * visible.zoom,
			);
		}
		const clamped = constrainCamera(bounds, { x: 9999, y: -9999, zoom: 1 });
		expect(Math.abs(clamped.x)).toBeLessThan(bounds.width);
	});

	it('projects stable world annotations accurately across camera and resize updates', () => {
		const mapBounds = { x: 0, y: 0, width: 200, height: 100 };
		const anchors: Record<string, { x: number; y: number }> = {
			north: { x: 50, y: 25 },
		};
		const pins = [
			{ id: 'pin-1', location: 'north', kind: 'target', label: 'Reinforce' },
		];

		const fitProj = projectCamera(mapBounds, FIT_CAMERA, {
			width: 400,
			height: 200,
		});
		const [first] = projectAnnotations(pins, (loc) => anchors[loc], fitProj, {
			width: 400,
			height: 200,
		});
		expect(first.screen).toEqual({ x: 100, y: 50 });
		expect(first.visible).toBe(true);

		const zoomedProj = projectCamera(
			mapBounds,
			{ x: -50, y: -25, zoom: 2 },
			{ width: 800, height: 400 },
		);
		const [second] = projectAnnotations(
			pins,
			(loc) => anchors[loc],
			zoomedProj,
			{ width: 800, height: 400 },
		);
		expect(second.screen).toEqual(worldToScreen(zoomedProj, { x: 50, y: 25 }));
		expect(second.screen).toEqual({ x: 400, y: 200 });
	});

	it('reverses zoom immediately, smooths consistently across frame rates, and keeps >=20% map overlap on extreme pans', () => {
		const visible = { x: 0, y: 0, zoom: 1.5 };
		expect(
			wheelZoomCamera(bounds, visible, { ...visible, zoom: 3 }, 0.9, visible)
				.zoom,
		).toBeCloseTo(1.35);
		expect(
			wheelZoomCamera(bounds, visible, { ...visible, zoom: 0.8 }, 1.1, visible)
				.zoom,
		).toBeCloseTo(1.65);

		const destination = { x: 5, y: 2, zoom: 3 };
		const once = approachCamera(FIT_CAMERA, destination, 32, 45);
		const twice = approachCamera(
			approachCamera(FIT_CAMERA, destination, 16, 45),
			destination,
			16,
			45,
		);
		expect(twice.x).toBeCloseTo(once.x);
		expect(twice.y).toBeCloseTo(once.y);
		expect(twice.zoom).toBeCloseTo(once.zoom);

		for (const zoom of [MIN_ZOOM, 1, MAX_ZOOM]) {
			for (const sign of [-1, 1]) {
				const view = cameraView(
					bounds,
					constrainCamera(bounds, { x: sign * 1e6, y: sign * 1e6, zoom }),
				);
				const overlapX =
					Math.min(view.x + view.width, bounds.x + bounds.width) -
					Math.max(view.x, bounds.x);
				const overlapY =
					Math.min(view.y + view.height, bounds.y + bounds.height) -
					Math.max(view.y, bounds.y);
				expect(overlapX).toBeGreaterThanOrEqual(
					Math.min(view.width, bounds.width) * 0.2 - 1e-9,
				);
				expect(overlapY).toBeGreaterThanOrEqual(
					Math.min(view.height, bounds.height) * 0.2 - 1e-9,
				);
			}
		}
	});
});
