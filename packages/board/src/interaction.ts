import type { Point } from './camera.js';

export type TargetInputSource = 'mouse' | 'touch' | 'keyboard';

export interface TargetHitContext {
	pointerType: string;
	source: 'mouse' | 'touch';
	/** World units per CSS pixel (`projection.scale`), if provided. */
	scale?: number;
}

export interface TargetActivationContext {
	input: TargetInputSource;
	point?: Point;
	event?: Event;
}

export interface TargetInteractionSnapshot<TTarget> {
	/** Desktop hover target (respecting `hoverDelayMs` and `isImmediate`). */
	hovered: TTarget | null;
	/** Immediate un-delayed target under the desktop mouse pointer (for instant canvas highlight/cursor). */
	pointerTarget: TTarget | null;
	/** Touch target currently previewed and awaiting tap-2 confirmation. */
	touchPreview: TTarget | null;
	/** Keyboard-focused target. */
	focused: TTarget | null;
	/** Effective active target (`hovered ?? touchPreview ?? focused`). */
	activeTarget: TTarget | null;
	source: TargetInputSource | null;
	/** Latest local CSS pointer coordinates while hovering with mouse, or `null`. */
	pointer: Point | null;
}

export interface BoardTargetInteractionOptions<TTarget> {
	hitTest: (
		worldPoint: Point,
		context: TargetHitContext,
	) => TTarget | null | undefined;
	getKey: (target: TTarget) => string;
	getWorldPoint: (target: TTarget) => Point;
	screenToWorld: (screenPoint: Point) => Point | null | undefined;
	worldToScreen: (worldPoint: Point) => Point | null | undefined;
	getScale?: () => number;
	/** Desktop hover support (`false` disables hover completely; defaults to `true`). */
	hover?: boolean;
	/** Delay before revealing non-immediate hover targets in ms (defaults to `120`; `0` disables delay). */
	hoverDelayMs?: number | ((target: TTarget) => number);
	/** Return `true` to bypass `hoverDelayMs` for prominent/actionable targets. */
	isImmediate?: (target: TTarget) => boolean;
	/** Custom comparator to detect meaningful target updates (defaults to `getKey(a) === getKey(b)`). */
	areTargetsEqual?: (a: TTarget | null, b: TTarget | null) => boolean;
	/** Enable touch two-tap preview (tap 1 previews, tap 2 confirms; defaults to `true`). */
	twoTapTouch?: boolean;
	/** Per-target/event override for touch two-tap behavior (e.g. disable in pin-placement mode). */
	shouldUseTwoTap?: (target: TTarget, event: PointerEvent) => boolean;
	/** Forgiving screen-space radius in CSS px around `touchPreview` for tap-2 confirmation (defaults to `34`). */
	touchConfirmRadiusPx?: number;
	/** Return `false` if a target should preview/hover without activating. */
	canActivate?: (target: TTarget, context: TargetActivationContext) => boolean;
	onActivate?: (target: TTarget, context: TargetActivationContext) => void;
	onTargetChange?: (snapshot: TargetInteractionSnapshot<TTarget>) => void;
}

export interface BoardTargetInteraction<TTarget> {
	handlePointerDown: (localPoint: Point, event: PointerEvent) => void;
	handleHover: (localPoint: Point | null, event?: PointerEvent) => void;
	handleTap: (localPoint: Point, event: PointerEvent) => void;
	focusTarget: (target: TTarget | null) => void;
	clearFocus: () => void;
	clearTouchPreview: () => void;
	/** Re-evaluate current hover and optionally remap/prune `touchPreview` and `focused` after board updates. */
	refresh: (
		resolveTarget?: (previous: TTarget) => TTarget | null | undefined,
	) => void;
	clear: () => void;
	getSnapshot: () => TargetInteractionSnapshot<TTarget>;
	subscribe: (
		listener: (snapshot: TargetInteractionSnapshot<TTarget>) => void,
	) => () => void;
	dispose: () => void;
}

/**
 * Coordinates desktop delayed hover, touch two-tap preview/confirmation,
 * and keyboard focus tracking for interactive board targets.
 */
export function createBoardTargetInteraction<TTarget>(
	options: BoardTargetInteractionOptions<TTarget>,
): BoardTargetInteraction<TTarget> {
	const hoverEnabled = options.hover ?? true;
	const twoTapDefault = options.twoTapTouch ?? true;
	const confirmRadius = options.touchConfirmRadiusPx ?? 34;

	let hovered: TTarget | null = null;
	let pointerTarget: TTarget | null = null;
	let touchPreview: TTarget | null = null;
	let focused: TTarget | null = null;
	let pointer: Point | null = null;
	let hoverTimer: ReturnType<typeof setTimeout> | null = null;
	let pendingHoverKey: string | null = null;
	let pressedKey: string | null | undefined;
	let disposed = false;

	const listeners = new Set<
		(snapshot: TargetInteractionSnapshot<TTarget>) => void
	>();

	const sameTarget = (a: TTarget | null, b: TTarget | null): boolean => {
		if (a === b) return true;
		if (!a || !b) return false;
		if (options.areTargetsEqual) return options.areTargetsEqual(a, b);
		return options.getKey(a) === options.getKey(b);
	};

	const clearHoverTimer = () => {
		if (hoverTimer !== null) {
			clearTimeout(hoverTimer);
			hoverTimer = null;
		}
		pendingHoverKey = null;
	};

	const hitAt = (
		localPoint: Point,
		pointerType: string,
		source: 'mouse' | 'touch',
	): TTarget | null => {
		const worldPoint = options.screenToWorld(localPoint);
		if (!worldPoint) return null;
		return (
			options.hitTest(worldPoint, {
				pointerType,
				source,
				scale: options.getScale?.(),
			}) ?? null
		);
	};

	const resolveTouchHit = (
		localPoint: Point,
		pointerType: string,
		event?: PointerEvent,
	): TTarget | null => {
		const direct = hitAt(localPoint, pointerType, 'touch');
		if (
			direct &&
			(!options.canActivate ||
				options.canActivate(direct, {
					input: 'touch',
					point: localPoint,
					event,
				}))
		) {
			return direct;
		}
		if (touchPreview) {
			const previewScreen = options.worldToScreen(
				options.getWorldPoint(touchPreview),
			);
			if (
				previewScreen &&
				Math.hypot(
					localPoint.x - previewScreen.x,
					localPoint.y - previewScreen.y,
				) <= confirmRadius
			) {
				return touchPreview;
			}
		}
		return direct;
	};

	const buildSnapshot = (): TargetInteractionSnapshot<TTarget> => {
		const activeTarget = hovered ?? touchPreview ?? focused;
		const source: TargetInputSource | null = hovered
			? 'mouse'
			: touchPreview
				? 'touch'
				: focused
					? 'keyboard'
					: null;
		return {
			hovered,
			pointerTarget,
			touchPreview,
			focused,
			activeTarget,
			source,
			pointer: pointer ? { ...pointer } : null,
		};
	};

	const emit = () => {
		if (disposed) return;
		const snapshot = buildSnapshot();
		options.onTargetChange?.(snapshot);
		for (const listener of listeners) listener(snapshot);
	};

	const syncMouseHover = (pointerType = 'mouse') => {
		if (!hoverEnabled || !pointer) {
			const hadHover =
				pointerTarget !== null || hovered !== null || hoverTimer !== null;
			clearHoverTimer();
			pointerTarget = null;
			hovered = null;
			if (hadHover) emit();
			return;
		}

		const candidate = hitAt(pointer, pointerType, 'mouse');
		const targetChanged = !sameTarget(candidate, pointerTarget);
		if (!targetChanged) {
			if (candidate && hovered && sameTarget(candidate, hovered)) {
				hovered = candidate;
			}
			pointerTarget = candidate;
			return;
		}

		clearHoverTimer();
		pointerTarget = candidate;

		if (!candidate) {
			hovered = null;
			emit();
			return;
		}

		const delayMs = options.isImmediate?.(candidate)
			? 0
			: typeof options.hoverDelayMs === 'function'
				? options.hoverDelayMs(candidate)
				: (options.hoverDelayMs ?? 120);

		if (delayMs <= 0) {
			hovered = candidate;
			emit();
			return;
		}

		hovered = null;
		const candidateKey = options.getKey(candidate);
		pendingHoverKey = candidateKey;
		emit();

		hoverTimer = setTimeout(() => {
			hoverTimer = null;
			if (disposed || pendingHoverKey !== candidateKey) return;
			if (!pointerTarget || options.getKey(pointerTarget) !== candidateKey) {
				return;
			}
			pendingHoverKey = null;
			hovered = pointerTarget;
			emit();
		}, delayMs);
	};

	return {
		handlePointerDown(localPoint, event) {
			if (disposed) return;
			const isTouch = event.pointerType !== 'mouse';
			if (!isTouch) {
				const hadTouch = touchPreview !== null;
				touchPreview = null;
				pointer = hoverEnabled ? { ...localPoint } : null;
				const hit = hitAt(localPoint, event.pointerType, 'mouse');
				pressedKey = hit ? options.getKey(hit) : null;
				if (hadTouch) emit();
				syncMouseHover(event.pointerType);
				return;
			}

			const hadHover =
				pointer !== null || pointerTarget !== null || hovered !== null;
			clearHoverTimer();
			pointer = null;
			pointerTarget = null;
			hovered = null;
			const hit = resolveTouchHit(localPoint, event.pointerType, event);
			pressedKey = hit ? options.getKey(hit) : null;
			if (hadHover) emit();
		},

		handleHover(localPoint, event) {
			if (disposed || !hoverEnabled) return;
			if (!localPoint || (event && event.pointerType !== 'mouse')) {
				const hadPointer =
					pointer !== null || pointerTarget !== null || hovered !== null;
				clearHoverTimer();
				pointer = null;
				pointerTarget = null;
				hovered = null;
				if (hadPointer) emit();
				return;
			}
			pointer = { ...localPoint };
			syncMouseHover(event?.pointerType ?? 'mouse');
		},

		handleTap(localPoint, event) {
			if (disposed) return;
			const expectedKey = pressedKey;
			pressedKey = undefined;
			const isTouch = event.pointerType !== 'mouse';

			if (!isTouch) {
				const candidate = hitAt(localPoint, event.pointerType, 'mouse');
				if (!candidate) return;
				if (
					expectedKey !== undefined &&
					options.getKey(candidate) !== expectedKey
				) {
					return;
				}
				const ctx: TargetActivationContext = {
					input: 'mouse',
					point: localPoint,
					event,
				};
				if (!options.canActivate || options.canActivate(candidate, ctx)) {
					options.onActivate?.(candidate, ctx);
				}
				return;
			}

			const candidate = resolveTouchHit(localPoint, event.pointerType, event);
			if (!candidate) {
				if (touchPreview) {
					touchPreview = null;
					emit();
				}
				return;
			}
			if (
				expectedKey !== undefined &&
				options.getKey(candidate) !== expectedKey
			) {
				return;
			}

			const ctx: TargetActivationContext = {
				input: 'touch',
				point: localPoint,
				event,
			};
			const useTwoTap =
				twoTapDefault &&
				(options.shouldUseTwoTap
					? options.shouldUseTwoTap(candidate, event)
					: true);

			if (!useTwoTap) {
				if (touchPreview) {
					touchPreview = null;
					emit();
				}
				if (!options.canActivate || options.canActivate(candidate, ctx)) {
					options.onActivate?.(candidate, ctx);
				}
				return;
			}

			if (
				touchPreview &&
				options.getKey(touchPreview) === options.getKey(candidate)
			) {
				touchPreview = null;
				emit();
				if (!options.canActivate || options.canActivate(candidate, ctx)) {
					options.onActivate?.(candidate, ctx);
				}
				return;
			}

			touchPreview = candidate;
			emit();
		},

		focusTarget(target) {
			if (disposed) return;
			if (sameTarget(target, focused)) {
				focused = target;
				return;
			}
			focused = target;
			emit();
		},

		clearFocus() {
			if (disposed || focused === null) return;
			focused = null;
			emit();
		},

		clearTouchPreview() {
			if (disposed || touchPreview === null) return;
			touchPreview = null;
			emit();
		},

		refresh(resolveTarget) {
			if (disposed) return;
			let changed = false;
			if (resolveTarget) {
				if (touchPreview) {
					const nextPreview = resolveTarget(touchPreview) ?? null;
					if (!sameTarget(nextPreview, touchPreview)) {
						changed = true;
					}
					touchPreview = nextPreview;
				}
				if (focused) {
					const nextFocused = resolveTarget(focused) ?? null;
					if (!sameTarget(nextFocused, focused)) {
						changed = true;
					}
					focused = nextFocused;
				}
			}
			if (pointer && hoverEnabled) {
				const beforePointerTarget = pointerTarget;
				const beforeHovered = hovered;
				syncMouseHover();
				if (
					changed &&
					sameTarget(beforePointerTarget, pointerTarget) &&
					sameTarget(beforeHovered, hovered)
				) {
					emit();
				}
				return;
			}
			if (changed) emit();
		},

		clear() {
			if (disposed) return;
			const hadState =
				hovered !== null ||
				pointerTarget !== null ||
				touchPreview !== null ||
				focused !== null ||
				pointer !== null ||
				hoverTimer !== null;
			clearHoverTimer();
			hovered = null;
			pointerTarget = null;
			touchPreview = null;
			focused = null;
			pointer = null;
			pressedKey = undefined;
			if (hadState) emit();
		},

		getSnapshot: buildSnapshot,

		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},

		dispose() {
			disposed = true;
			clearHoverTimer();
			listeners.clear();
		},
	};
}
