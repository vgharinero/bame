import { clamp } from './camera.js';

/** Easing curves for `t` in `[0, 1]`; inputs outside that range are clamped. */

/** Hermite smoothstep: zero slope at both ends. */
export function smoothStep(t: number): number {
	const u = clamp(t, 0, 1);
	return u * u * (3 - 2 * u);
}

/** Fast start, gentle stop. */
export function easeOutCubic(t: number): number {
	return 1 - (1 - clamp(t, 0, 1)) ** 3;
}

/** Overshoots the target by an amount set by `overshoot`, then settles. */
export function easeOutBack(t: number, overshoot = 1.70158): number {
	const u = clamp(t, 0, 1) - 1;
	return 1 + (overshoot + 1) * u ** 3 + overshoot * u ** 2;
}
