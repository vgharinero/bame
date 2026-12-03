import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useRef,
	useSyncExternalStore,
} from 'react';
import type { AnnotationStore, BoardAnnotation } from './annotations.js';
import type { CameraBridge } from './camera-bridge.js';
import type { HudStore } from './hud-store.js';

export * from './viewport.js';

const CameraBridgeContext = createContext<CameraBridge | null>(null);
const noopSubscribe = () => () => {};

export interface CameraBridgeProviderProps {
	bridge: CameraBridge;
	children: ReactNode;
}

export function CameraBridgeProvider({
	bridge,
	children,
}: CameraBridgeProviderProps) {
	return (
		<CameraBridgeContext.Provider value={bridge}>
			{children}
		</CameraBridgeContext.Provider>
	);
}

export function useCameraBridge(): CameraBridge | null {
	return useContext(CameraBridgeContext);
}

/** Subscribe to one camera-bridge getter; `fallback` applies without a bridge and on the server. */
function useBridgeValue<
	K extends 'getReady' | 'getFit' | 'getZoom' | 'getDragging',
>(
	getter: K,
	fallback: ReturnType<CameraBridge[K]>,
): ReturnType<CameraBridge[K]> {
	const bridge = useCameraBridge();
	const read = () =>
		(bridge ? bridge[getter]() : fallback) as ReturnType<CameraBridge[K]>;
	return useSyncExternalStore(
		bridge?.subscribe ?? noopSubscribe,
		read,
		() => fallback,
	);
}

export function useCameraReady(): boolean {
	return useBridgeValue('getReady', false);
}

export function useCameraFit(): boolean {
	return useBridgeValue('getFit', true);
}

export function useCameraZoom(): number {
	return useBridgeValue('getZoom', 1);
}

export function useCameraDragging(): boolean {
	return useBridgeValue('getDragging', false);
}

export function useHudStore<TState extends object, TSelected = TState>(
	store: HudStore<TState>,
	selector?: (state: TState) => TSelected,
	isEqual: (a: TSelected, b: TSelected) => boolean = Object.is,
): TSelected {
	const cacheRef = useRef<{ state: TState; value: TSelected } | null>(null);
	const selectorRef = useRef(selector);
	selectorRef.current = selector;
	const isEqualRef = useRef(isEqual);
	isEqualRef.current = isEqual;

	const getSnapshot = useCallback((): TSelected => {
		const state = store.getState();
		const select = selectorRef.current;
		if (!select) return state as unknown as TSelected;
		const cached = cacheRef.current;
		if (cached && Object.is(cached.state, state)) {
			return cached.value;
		}
		const nextValue = select(state);
		if (cached && isEqualRef.current(cached.value, nextValue)) {
			cached.state = state;
			return cached.value;
		}
		cacheRef.current = { state, value: nextValue };
		return nextValue;
	}, [store]);

	const getServerSnapshot = useCallback((): TSelected => {
		const state = store.getServerSnapshot();
		const select = selectorRef.current;
		return select ? select(state) : (state as unknown as TSelected);
	}, [store]);

	return useSyncExternalStore(store.subscribe, getSnapshot, getServerSnapshot);
}

export function useAnnotations<TLoc = string, TMeta = unknown>(
	store: AnnotationStore<TLoc, TMeta>,
	scope: string,
): readonly BoardAnnotation<TLoc, TMeta>[] {
	return useSyncExternalStore(
		store.subscribe,
		() => store.getAnnotations(scope),
		store.getServerSnapshot,
	);
}
