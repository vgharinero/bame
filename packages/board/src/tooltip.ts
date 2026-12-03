import type { Point, ViewportSize } from './camera.js';

export interface TooltipSafeInsets {
	top?: number;
	right?: number;
	bottom?: number;
	left?: number;
}

export interface TooltipMeasureSize {
	width: number;
	height: number;
}

export interface PositionBoardTooltipOptions {
	tooltip: HTMLElement;
	/** Coordinate bounds to clamp within (defaults to `window.innerWidth` x `window.innerHeight`). */
	viewport?: ViewportSize;
	/** Pointer coordinates in the same coordinate space as `viewport` (used for mouse hover). */
	pointer?: Point | null;
	/** Target anchor coordinates in the same coordinate space as `viewport` (used when `pointer` is absent). */
	anchor?: Point | null;
	/** Offset from `pointer` in pointer mode (defaults to `{ x: 12, y: 18 }`). */
	pointerOffset?: Point;
	/** Vertical gap above/below `anchor` in anchor mode (defaults to `26`). */
	anchorOffsetPx?: number;
	/** Safe viewport padding or HUD bar insets (number, object, or resolver function). */
	safeInsets?: number | TooltipSafeInsets | (() => TooltipSafeInsets);
	/** Minimum measured dimensions before browser layout paint (defaults to `{ width: 120, height: 36 }`). */
	fallbackSize?: TooltipMeasureSize;
}

export interface TooltipPositionResult {
	left: number;
	top: number;
	placement: 'pointer' | 'above' | 'below';
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function resolveInsets(
	safeInsets?: number | TooltipSafeInsets | (() => TooltipSafeInsets),
): Required<TooltipSafeInsets> {
	if (typeof safeInsets === 'number') {
		return {
			top: safeInsets,
			right: safeInsets,
			bottom: safeInsets,
			left: safeInsets,
		};
	}
	const resolved =
		typeof safeInsets === 'function' ? safeInsets() : (safeInsets ?? {});
	return {
		top: resolved.top ?? 8,
		right: resolved.right ?? 8,
		bottom: resolved.bottom ?? 8,
		left: resolved.left ?? 8,
	};
}

function resolveViewport(viewport?: ViewportSize): ViewportSize {
	if (viewport) return viewport;
	if (typeof window !== 'undefined') {
		return { width: window.innerWidth, height: window.innerHeight };
	}
	return { width: 1280, height: 720 };
}

/**
 * Position a DOM tooltip near a pointer or centered above/below a projected
 * target anchor, flipping below when top safe insets lack room and clamping
 * inside the viewport.
 */
export function positionBoardTooltip(
	options: PositionBoardTooltipOptions,
): TooltipPositionResult | null {
	const { tooltip, pointer, anchor } = options;
	if (!pointer && !anchor) return null;

	const viewport = resolveViewport(options.viewport);
	const insets = resolveInsets(options.safeInsets);
	const minWidth = options.fallbackSize?.width ?? 120;
	const minHeight = options.fallbackSize?.height ?? 36;
	const width = Math.max(minWidth, tooltip.offsetWidth);
	const height = Math.max(minHeight, tooltip.offsetHeight);

	if (pointer) {
		const offsetX = options.pointerOffset?.x ?? 12;
		const offsetY = options.pointerOffset?.y ?? 18;
		const maxLeft = Math.max(
			insets.left,
			viewport.width - insets.right - width,
		);
		const maxTop = Math.max(
			insets.top,
			viewport.height - insets.bottom - height,
		);
		const left = clamp(pointer.x + offsetX, insets.left, maxLeft);
		const top = clamp(pointer.y + offsetY, insets.top, maxTop);
		tooltip.style.left = `${left}px`;
		tooltip.style.top = `${top}px`;
		return { left, top, placement: 'pointer' };
	}

	if (!anchor) return null;
	const anchorOffset = options.anchorOffsetPx ?? 26;
	const maxLeft = Math.max(insets.left, viewport.width - insets.right - width);
	const maxTop = Math.max(insets.top, viewport.height - insets.bottom - height);
	const left = clamp(anchor.x - width / 2, insets.left, maxLeft);
	const above = anchor.y - height - anchorOffset;
	const below = anchor.y + anchorOffset;
	const placement = above >= insets.top ? 'above' : 'below';
	const top = clamp(placement === 'above' ? above : below, insets.top, maxTop);
	tooltip.style.left = `${left}px`;
	tooltip.style.top = `${top}px`;
	return { left, top, placement };
}
