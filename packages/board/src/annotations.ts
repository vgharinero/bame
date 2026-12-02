import {
	type Point,
	type Projection,
	type ViewportSize,
	worldToScreen,
} from './camera.js';

/**
 * Stable world-anchored board annotation (e.g. planning pins, target markers).
 * Games define `location`, visuals (`kind`), and ownership/visibility rules.
 */
export interface BoardAnnotation<TLoc = string, TMeta = unknown> {
	id: string;
	location: TLoc;
	kind: string;
	label?: string;
	data?: TMeta;
}

export interface ProjectedAnnotation<TLoc = string, TMeta = unknown> {
	annotation: BoardAnnotation<TLoc, TMeta>;
	world: Point;
	screen: Point;
	visible: boolean;
}

/**
 * Project board annotations from stable game locations into CSS viewport pixels
 * so pins and tactical markers remain anchored across pan, zoom, and resize.
 */
export function projectAnnotations<TLoc = string, TMeta = unknown>(
	annotations: ReadonlyArray<BoardAnnotation<TLoc, TMeta>>,
	resolveWorldPoint: (location: TLoc) => Point | null | undefined,
	projection: Projection,
	viewport?: ViewportSize,
): ProjectedAnnotation<TLoc, TMeta>[] {
	const result: ProjectedAnnotation<TLoc, TMeta>[] = [];
	for (const annotation of annotations) {
		const world = resolveWorldPoint(annotation.location);
		if (!world) continue;
		const screen = worldToScreen(projection, world);
		const visible = viewport
			? screen.x >= 0 &&
				screen.y >= 0 &&
				screen.x <= viewport.width &&
				screen.y <= viewport.height
			: true;
		result.push({
			annotation,
			world,
			screen,
			visible,
		});
	}
	return result;
}
