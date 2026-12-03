export interface HudStore<TState extends object> {
	getState: () => TState;
	getServerSnapshot: () => TState;
	setState: (updater: Partial<TState> | ((prev: TState) => TState)) => void;
	reset: () => void;
	subscribe: (listener: () => void) => () => void;
	subscribeSlice: <TSlice>(
		selector: (state: TState) => TSlice,
		listener: (slice: TSlice, prevSlice: TSlice) => void,
		isEqual?: (a: TSlice, b: TSlice) => boolean,
	) => () => void;
}

function shallowEqualObject<T extends object>(a: T, b: T): boolean {
	if (Object.is(a, b)) return true;
	const keysA = Object.keys(a) as Array<keyof T>;
	const keysB = Object.keys(b) as Array<keyof T>;
	if (keysA.length !== keysB.length) return false;
	for (const key of keysA) {
		if (!Object.hasOwn(b, key) || !Object.is(a[key], b[key])) return false;
	}
	return true;
}

/**
 * Minimal external HUD state store so games define their own arbitrary tool,
 * selection, layer, or phase state without coupling `@bame/board` to any game UI.
 */
export function createHudStore<TState extends object>(
	initialState: TState,
): HudStore<TState> {
	const initial = { ...initialState };
	let state = { ...initialState };
	const listeners = new Set<() => void>();

	const notify = () => {
		for (const listener of listeners) listener();
	};

	const setState: HudStore<TState>['setState'] = (updater) => {
		const next =
			typeof updater === 'function'
				? updater(state)
				: ({ ...state, ...updater } as TState);
		if (shallowEqualObject(state, next)) return;
		state = next;
		notify();
	};

	const subscribe: HudStore<TState>['subscribe'] = (listener) => {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	};

	return {
		getState: () => state,
		getServerSnapshot: () => initial,
		setState,
		reset() {
			if (shallowEqualObject(state, initial)) return;
			state = { ...initial };
			notify();
		},
		subscribe,
		subscribeSlice(selector, listener, isEqual = Object.is) {
			let current = selector(state);
			return subscribe(() => {
				const next = selector(state);
				if (!isEqual(current, next)) {
					const prev = current;
					current = next;
					listener(next, prev);
				}
			});
		},
	};
}
