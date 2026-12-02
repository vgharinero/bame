import type { ReadableStore } from '@bame/vanilla';
import { type DependencyList, useEffect, useRef, useState } from 'react';

function depsEqual(a: DependencyList, b: DependencyList): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) {
		if (!Object.is(a[i], b[i])) return false;
	}
	return true;
}

/**
 * Subscribe a React component to a `@bame/vanilla` `ReadableStore` with
 * StrictMode-safe teardown and synchronized option updates.
 */
export function useVanillaStore<
	TStore extends ReadableStore<TSnap>,
	TSnap = ReturnType<TStore['getSnapshot']>,
>(
	factory: () => TStore,
	keyDeps: DependencyList,
	sync?: (store: TStore) => void,
	syncDeps: DependencyList = [],
): { store: TStore; snapshot: TSnap } {
	const holderRef = useRef<{
		store: TStore;
		deps: DependencyList;
		destroyed: boolean;
	} | null>(null);

	let keyChanged = false;
	if (!holderRef.current || !depsEqual(holderRef.current.deps, keyDeps)) {
		holderRef.current = {
			store: factory(),
			deps: keyDeps,
			destroyed: false,
		};
		keyChanged = true;
	}

	const holder = holderRef.current;
	const [snapshot, setSnapshot] = useState<TSnap>(() =>
		holder.store.getSnapshot(),
	);

	if (keyChanged) {
		const fresh = holder.store.getSnapshot();
		if (!Object.is(snapshot, fresh)) {
			setSnapshot(() => fresh);
		}
	}

	useEffect(() => {
		let active = holderRef.current;
		if (!active || active.destroyed || !depsEqual(active.deps, keyDeps)) {
			active = {
				store: factory(),
				deps: keyDeps,
				destroyed: false,
			};
			holderRef.current = active;
		}
		const target = active;
		const unsub = target.store.subscribe((next) => {
			setSnapshot(() => next);
		});
		sync?.(target.store);
		const latest = target.store.getSnapshot();
		setSnapshot((prev) => (Object.is(prev, latest) ? prev : latest));
		return () => {
			unsub();
			target.destroyed = true;
			target.store.destroy();
		};
		// biome-ignore lint/correctness/useExhaustiveDependencies: callers control store lifecycle dependencies via keyDeps
	}, keyDeps);

	useEffect(() => {
		const active = holderRef.current;
		if (active && !active.destroyed) {
			sync?.(active.store);
		}
		// biome-ignore lint/correctness/useExhaustiveDependencies: callers specify option dependencies explicitly via syncDeps
	}, syncDeps);

	return { store: holder.store, snapshot };
}
