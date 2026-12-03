import type { ReadableStore } from '@bame/vanilla';
import {
	type ComputedRef,
	computed,
	type MaybeRefOrGetter,
	onScopeDispose,
	type Ref,
	shallowRef,
	watch,
} from 'vue';

/**
 * Bind a framework-agnostic `@bame/vanilla` `ReadableStore` to a Vue `Ref`
 * and clean up both the subscription and store when the Vue effect scope ends.
 */
export function bindStoreRef<T>(store: ReadableStore<T>): Ref<T> {
	const snapshot = shallowRef(store.getSnapshot()) as Ref<T>;
	const unsub = store.subscribe((next) => {
		snapshot.value = next;
	});
	onScopeDispose(() => {
		unsub();
		store.destroy();
	});
	return snapshot;
}

/** `T` with the `K` fields also accepting refs or getters (reactive inputs). */
export type WithRefs<T, K extends keyof T> = Omit<T, K> & {
	[P in keyof Pick<T, K>]: MaybeRefOrGetter<T[P]>;
};

/**
 * One read-only `computed` ref per field of a store snapshot (store snapshots
 * keep a fixed shape), so composables can return `...snapshotRefs(snap)`.
 */
export function snapshotRefs<T extends object>(
	snap: Ref<T>,
): { readonly [K in keyof T]: ComputedRef<T[K]> } {
	return Object.fromEntries(
		Object.keys(snap.value).map((key) => [
			key,
			computed(() => snap.value[key as keyof T]),
		]),
	) as { readonly [K in keyof T]: ComputedRef<T[K]> };
}

/**
 * Create a store from reactive options, bind its snapshot, and push every
 * options change into it (`apply` defaults to `store.update`).
 */
export function bindOptionsStore<
	TOptions,
	TStore extends ReadableStore<object>,
>(
	create: (options: TOptions) => TStore,
	resolve: () => TOptions,
	apply: (store: TStore, options: TOptions) => void = (store, options) =>
		(store as unknown as { update(options: TOptions): void }).update(options),
): { store: TStore; snap: Ref<ReturnType<TStore['getSnapshot']>> } {
	const store = create(resolve());
	const snap = bindStoreRef(store) as Ref<ReturnType<TStore['getSnapshot']>>;
	watch(resolve, (next) => apply(store, next));
	return { store, snap };
}
