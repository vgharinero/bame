import {
	type Point,
	type Projection,
	type ViewportSize,
	worldToScreen,
} from './camera.js';

/**
 * Stable world-anchored board annotation (e.g. planning pins, target markers,
 * territory notes, move highlights). Games define `location`, visuals (`kind`),
 * and optional `label` / `data`.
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

export interface AnnotationStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export interface AnnotationStoreOptions<TLoc = string, TMeta = unknown> {
	/** Storage key prefix (defaults to `'bame:annotations:'`). */
	prefix?: string;
	/** Custom storage backend; pass `null` for memory-only. Defaults to `window.localStorage` when available. */
	storage?: AnnotationStorage | null;
	/** Derive a canonical ID when replacing/toggling a single annotation per location. */
	keyForLocation?: (location: TLoc) => string;
	/** Optional runtime guard applied when hydrating persisted annotations. */
	validate?: (item: unknown) => item is BoardAnnotation<TLoc, TMeta>;
}

export interface AnnotationInput<TLoc = string, TMeta = unknown> {
	id?: string;
	location: TLoc;
	kind: string;
	label?: string;
	data?: TMeta;
}

export interface AnnotationStore<TLoc = string, TMeta = unknown> {
	getAnnotations(scope: string): readonly BoardAnnotation<TLoc, TMeta>[];
	getServerSnapshot(): readonly BoardAnnotation<TLoc, TMeta>[];
	subscribe(listener: () => void): () => void;
	/** Insert or replace an annotation by `annotation.id`. */
	upsert(
		scope: string,
		annotation: BoardAnnotation<TLoc, TMeta>,
	): BoardAnnotation<TLoc, TMeta>;
	/** Add a new annotation (auto-generating a unique `id` if omitted, allowing multiple markers per location). */
	add(
		scope: string,
		annotation: AnnotationInput<TLoc, TMeta>,
	): BoardAnnotation<TLoc, TMeta>;
	/** Convenience single-marker-per-location upsert using `id ?? keyForLocation(location)`. */
	setAtLocation(
		scope: string,
		location: TLoc,
		kind: string,
		options?: { id?: string; label?: string; data?: TMeta },
	): BoardAnnotation<TLoc, TMeta>;
	/** Toggle an annotation by `id ?? keyForLocation(location)`: removes when same `kind` exists, else upserts. */
	toggle(scope: string, annotation: AnnotationInput<TLoc, TMeta>): boolean;
	update(
		scope: string,
		id: string,
		patch: Partial<Omit<BoardAnnotation<TLoc, TMeta>, 'id'>>,
	): void;
	remove(scope: string, id: string): void;
	clear(scope: string): void;
}

const EMPTY: readonly BoardAnnotation<unknown, unknown>[] = Object.freeze([]);

function defaultStorage(): AnnotationStorage | null {
	if (typeof globalThis === 'undefined') return null;
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

function defaultLocationKey<TLoc>(location: TLoc): string {
	return typeof location === 'string' ? location : JSON.stringify(location);
}

function defaultValidate<TLoc, TMeta>(
	item: unknown,
): item is BoardAnnotation<TLoc, TMeta> {
	if (!item || typeof item !== 'object') return false;
	const candidate = item as Record<string, unknown>;
	return (
		typeof candidate.id === 'string' &&
		typeof candidate.kind === 'string' &&
		'location' in candidate &&
		candidate.location !== undefined
	);
}

/**
 * Create a scoped external store for `BoardAnnotation<TLoc, TMeta>` backed by
 * `localStorage`, custom storage, or memory, compatible with `useSyncExternalStore`
 * and `projectAnnotations`.
 */
export function createAnnotationStore<TLoc = string, TMeta = unknown>(
	options?: AnnotationStoreOptions<TLoc, TMeta>,
): AnnotationStore<TLoc, TMeta> {
	const prefix = options?.prefix ?? 'bame:annotations:';
	const keyForLocation = options?.keyForLocation ?? defaultLocationKey;
	const validate = options?.validate ?? defaultValidate<TLoc, TMeta>;
	const hasExplicitStorage = options !== undefined && 'storage' in options;
	const cache = new Map<string, readonly BoardAnnotation<TLoc, TMeta>[]>();
	const listeners = new Set<() => void>();
	let nextSeq = 1;

	const resolveStorage = (): AnnotationStorage | null =>
		hasExplicitStorage ? (options?.storage ?? null) : defaultStorage();

	const storageKey = (scope: string) => `${prefix}${scope}`;

	const readScope = (
		scope: string,
	): readonly BoardAnnotation<TLoc, TMeta>[] => {
		const storage = resolveStorage();
		if (!storage) return EMPTY as readonly BoardAnnotation<TLoc, TMeta>[];
		try {
			const raw = storage.getItem(storageKey(scope));
			if (!raw) return EMPTY as readonly BoardAnnotation<TLoc, TMeta>[];
			const parsed = JSON.parse(raw);
			if (!Array.isArray(parsed)) {
				return EMPTY as readonly BoardAnnotation<TLoc, TMeta>[];
			}
			const valid = parsed.filter(validate);
			return valid.length
				? valid
				: (EMPTY as readonly BoardAnnotation<TLoc, TMeta>[]);
		} catch {
			return EMPTY as readonly BoardAnnotation<TLoc, TMeta>[];
		}
	};

	const snapshot = (scope: string): readonly BoardAnnotation<TLoc, TMeta>[] => {
		let list = cache.get(scope);
		if (!list) {
			list = readScope(scope);
			cache.set(scope, list);
		}
		return list;
	};

	const writeScope = (
		scope: string,
		next: readonly BoardAnnotation<TLoc, TMeta>[],
	): void => {
		cache.set(scope, next);
		const storage = resolveStorage();
		if (storage) {
			try {
				if (next.length) {
					storage.setItem(storageKey(scope), JSON.stringify(next));
				} else {
					storage.removeItem(storageKey(scope));
				}
			} catch {
				/* Storage is optional. */
			}
		}
		for (const listener of listeners) listener();
	};

	const generateId = (location: TLoc): string => {
		const base = keyForLocation(location);
		if (
			typeof crypto !== 'undefined' &&
			typeof crypto.randomUUID === 'function'
		) {
			return `${base}:${crypto.randomUUID()}`;
		}
		return `${base}:${nextSeq++}`;
	};

	const normalizeAnnotation = (
		annotation: BoardAnnotation<TLoc, TMeta>,
		existing?: BoardAnnotation<TLoc, TMeta>,
	): BoardAnnotation<TLoc, TMeta> => {
		const trimmedLabel =
			annotation.label !== undefined
				? annotation.label.trim() || undefined
				: existing?.label;
		const data =
			annotation.data !== undefined ? annotation.data : existing?.data;
		return {
			id: annotation.id,
			location: annotation.location,
			kind: annotation.kind,
			...(trimmedLabel !== undefined ? { label: trimmedLabel } : {}),
			...(data !== undefined ? { data } : {}),
		};
	};

	const upsert = (
		scope: string,
		annotation: BoardAnnotation<TLoc, TMeta>,
	): BoardAnnotation<TLoc, TMeta> => {
		const current = snapshot(scope);
		const existing = current.find((item) => item.id === annotation.id);
		const normalized = normalizeAnnotation(annotation, existing);
		writeScope(
			scope,
			existing
				? current.map((item) => (item.id === normalized.id ? normalized : item))
				: [...current, normalized],
		);
		return normalized;
	};

	return {
		getAnnotations: snapshot,
		getServerSnapshot: () => EMPTY as readonly BoardAnnotation<TLoc, TMeta>[],
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		upsert,
		add(scope, input) {
			const id = input.id ?? generateId(input.location);
			return upsert(scope, {
				id,
				location: input.location,
				kind: input.kind,
				label: input.label,
				data: input.data,
			});
		},
		setAtLocation(scope, location, kind, opts) {
			const id = opts?.id ?? keyForLocation(location);
			return upsert(scope, {
				id,
				location,
				kind,
				label: opts?.label,
				data: opts?.data,
			});
		},
		toggle(scope, input) {
			const id = input.id ?? keyForLocation(input.location);
			const current = snapshot(scope);
			const existing = current.find((item) => item.id === id);
			if (existing && existing.kind === input.kind) {
				writeScope(
					scope,
					current.filter((item) => item.id !== id),
				);
				return false;
			}
			upsert(scope, {
				id,
				location: input.location,
				kind: input.kind,
				label: input.label,
				data: input.data,
			});
			return true;
		},
		update(scope, id, patch) {
			const current = snapshot(scope);
			if (!current.some((item) => item.id === id)) return;
			writeScope(
				scope,
				current.map((item) => {
					if (item.id !== id) return item;
					const nextLabel =
						'label' in patch ? patch.label?.trim() || undefined : item.label;
					const nextData = 'data' in patch ? patch.data : item.data;
					const { label: _l, data: _d, ...rest } = item;
					return {
						...rest,
						location:
							'location' in patch && patch.location !== undefined
								? patch.location
								: item.location,
						kind:
							'kind' in patch && patch.kind !== undefined
								? patch.kind
								: item.kind,
						...(nextLabel !== undefined ? { label: nextLabel } : {}),
						...(nextData !== undefined ? { data: nextData } : {}),
					};
				}),
			);
		},
		remove(scope, id) {
			const current = snapshot(scope);
			const next = current.filter((item) => item.id !== id);
			if (next.length === current.length) return;
			writeScope(scope, next);
		},
		clear(scope) {
			const current = snapshot(scope);
			const storage = resolveStorage();
			if (current.length === 0 && !storage) return;
			writeScope(scope, EMPTY as readonly BoardAnnotation<TLoc, TMeta>[]);
		},
	};
}
