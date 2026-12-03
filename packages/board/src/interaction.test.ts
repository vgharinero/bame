// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnnotationStore } from './annotations.js';
import type { Point } from './camera.js';
import { createBoardTargetInteraction } from './interaction.js';
import { positionBoardTooltip } from './tooltip.js';

interface TestTarget {
	key: string;
	x: number;
	y: number;
	prominent?: boolean;
	activatable?: boolean;
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	localStorage.clear();
});

describe('@bame/board target interaction & tooltip positioning', () => {
	function makeInteraction(overrides?: {
		hoverDelayMs?: number;
		twoTapTouch?: boolean;
		shouldUseTwoTap?: (t: TestTarget, e: PointerEvent) => boolean;
	}) {
		const targets: TestTarget[] = [
			{ key: 'btn', x: 100, y: 100, prominent: true, activatable: true },
			{ key: 'tile', x: 250, y: 200, prominent: false, activatable: false },
		];
		const onActivate = vi.fn();
		const onTargetChange = vi.fn();

		const interaction = createBoardTargetInteraction<TestTarget>({
			hitTest: (world, ctx) => {
				const radius = ctx.source === 'touch' ? 20 : 12;
				return (
					targets.find(
						(t) => Math.hypot(world.x - t.x, world.y - t.y) <= radius,
					) ?? null
				);
			},
			getKey: (t) => t.key,
			getWorldPoint: (t) => ({ x: t.x, y: t.y }),
			screenToWorld: (pt: Point) => pt,
			worldToScreen: (pt: Point) => pt,
			hoverDelayMs: overrides?.hoverDelayMs ?? 300,
			isImmediate: (t) => Boolean(t.prominent),
			twoTapTouch: overrides?.twoTapTouch,
			shouldUseTwoTap: overrides?.shouldUseTwoTap,
			touchConfirmRadiusPx: 34,
			canActivate: (t) => Boolean(t.activatable),
			onActivate,
			onTargetChange,
		});

		return { interaction, targets, onActivate, onTargetChange };
	}

	it('reveals prominent hover targets immediately and delays passive targets until hoverDelayMs', () => {
		vi.useFakeTimers();
		const { interaction, onTargetChange } = makeInteraction({
			hoverDelayMs: 300,
		});

		// Immediate target updates hovered & activeTarget synchronously
		interaction.handleHover(
			{ x: 100, y: 100 },
			new PointerEvent('pointermove', { pointerType: 'mouse' }),
		);
		expect(interaction.getSnapshot().hovered?.key).toBe('btn');
		expect(interaction.getSnapshot().activeTarget?.key).toBe('btn');
		expect(interaction.getSnapshot().source).toBe('mouse');

		// Passive target updates pointerTarget synchronously, delays hovered
		interaction.handleHover(
			{ x: 250, y: 200 },
			new PointerEvent('pointermove', { pointerType: 'mouse' }),
		);
		expect(interaction.getSnapshot().pointerTarget?.key).toBe('tile');
		expect(interaction.getSnapshot().hovered).toBeNull();
		expect(interaction.getSnapshot().activeTarget).toBeNull();

		vi.advanceTimersByTime(299);
		expect(interaction.getSnapshot().hovered).toBeNull();

		vi.advanceTimersByTime(1);
		expect(interaction.getSnapshot().hovered?.key).toBe('tile');
		expect(interaction.getSnapshot().activeTarget?.key).toBe('tile');
		expect(interaction.getSnapshot().source).toBe('mouse');

		// Moving off board clears hover
		interaction.handleHover(null);
		expect(interaction.getSnapshot().hovered).toBeNull();
		expect(interaction.getSnapshot().pointerTarget).toBeNull();
		expect(onTargetChange).toHaveBeenCalled();

		interaction.dispose();
	});

	it('handles two-tap touch preview, touchConfirmRadiusPx tolerance, dismissal, and shouldUseTwoTap opt-out', () => {
		const { interaction, onActivate } = makeInteraction();

		// Tap 1 on touch previews without activating
		const down1 = new PointerEvent('pointerdown', {
			pointerId: 1,
			pointerType: 'touch',
		});
		const up1 = new PointerEvent('pointerup', {
			pointerId: 1,
			pointerType: 'touch',
		});
		interaction.handlePointerDown({ x: 105, y: 100 }, down1);
		interaction.handleTap({ x: 105, y: 100 }, up1);
		expect(interaction.getSnapshot().touchPreview?.key).toBe('btn');
		expect(interaction.getSnapshot().source).toBe('touch');
		expect(onActivate).not.toHaveBeenCalled();

		// Tap 2 slightly outside hitTest radius (20px) but within touchConfirmRadiusPx (34px) confirms activation
		const down2 = new PointerEvent('pointerdown', {
			pointerId: 2,
			pointerType: 'touch',
		});
		const up2 = new PointerEvent('pointerup', {
			pointerId: 2,
			pointerType: 'touch',
		});
		interaction.handlePointerDown({ x: 128, y: 100 }, down2);
		interaction.handleTap({ x: 128, y: 100 }, up2);
		expect(onActivate).toHaveBeenCalledTimes(1);
		expect(onActivate.mock.calls[0][0].key).toBe('btn');
		expect(onActivate.mock.calls[0][1].input).toBe('touch');
		expect(interaction.getSnapshot().touchPreview).toBeNull();

		// Tap 1 followed by clearTouchPreview dismisses stale preview
		interaction.handlePointerDown({ x: 100, y: 100 }, down1);
		interaction.handleTap({ x: 100, y: 100 }, up1);
		expect(interaction.getSnapshot().touchPreview?.key).toBe('btn');
		interaction.clearTouchPreview();
		expect(interaction.getSnapshot().touchPreview).toBeNull();

		// Opting out of two-tap via shouldUseTwoTap activates on first tap
		const direct = makeInteraction({ shouldUseTwoTap: () => false });
		direct.interaction.handlePointerDown({ x: 100, y: 100 }, down1);
		direct.interaction.handleTap({ x: 100, y: 100 }, up1);
		expect(direct.onActivate).toHaveBeenCalledTimes(1);
		expect(direct.interaction.getSnapshot().touchPreview).toBeNull();
	});

	it('tracks keyboard focus alongside hover/touch and clears cleanly', () => {
		const { interaction, targets } = makeInteraction();
		interaction.focusTarget(targets[0]);
		expect(interaction.getSnapshot().focused?.key).toBe('btn');
		expect(interaction.getSnapshot().activeTarget?.key).toBe('btn');
		expect(interaction.getSnapshot().source).toBe('keyboard');

		interaction.clearFocus();
		expect(interaction.getSnapshot().focused).toBeNull();
		expect(interaction.getSnapshot().activeTarget).toBeNull();
		expect(interaction.getSnapshot().source).toBeNull();
	});

	it('positionBoardTooltip clamps pointer tooltips and flips anchor tooltips when top safe inset lacks space', () => {
		const tooltip = document.createElement('div');
		Object.defineProperty(tooltip, 'offsetWidth', { value: 140 });
		Object.defineProperty(tooltip, 'offsetHeight', { value: 40 });

		// Pointer mode clamped to right/bottom safe insets
		const ptr = positionBoardTooltip({
			tooltip,
			viewport: { width: 300, height: 200 },
			pointer: { x: 280, y: 190 },
			safeInsets: { top: 10, right: 10, bottom: 10, left: 10 },
		});
		expect(ptr).toEqual({ left: 150, top: 150, placement: 'pointer' });
		expect(tooltip.style.left).toBe('150px');
		expect(tooltip.style.top).toBe('150px');

		// Anchor mode places above when there is room
		const above = positionBoardTooltip({
			tooltip,
			viewport: { width: 400, height: 300 },
			anchor: { x: 200, y: 150 },
			anchorOffsetPx: 26,
			safeInsets: { top: 20, right: 8, bottom: 20, left: 8 },
		});
		expect(above).toEqual({ left: 130, top: 84, placement: 'above' });

		// Anchor near top safe bar flips below
		const below = positionBoardTooltip({
			tooltip,
			viewport: { width: 400, height: 300 },
			anchor: { x: 20, y: 60 },
			anchorOffsetPx: 26,
			safeInsets: { top: 50, right: 8, bottom: 20, left: 8 },
		});
		expect(below).toEqual({ left: 8, top: 86, placement: 'below' });
	});

	it('createAnnotationStore resolves globalThis.localStorage even when window is absent', () => {
		const backing = new Map<string, string>();
		const mockStorage = {
			getItem: (k: string) => backing.get(k) ?? null,
			setItem: (k: string, v: string) => {
				backing.set(k, v);
			},
			removeItem: (k: string) => {
				backing.delete(k);
			},
		};
		vi.stubGlobal('window', undefined);
		vi.stubGlobal('localStorage', mockStorage);

		const store = createAnnotationStore({ prefix: 'worker:notes:' });
		store.setAtLocation('g1', '0,0', 'target', { label: 'Capital' });
		expect(backing.get('worker:notes:g1')).toContain('Capital');
	});
});
