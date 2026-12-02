import type { ReadableStore } from '@bame/vanilla';
import { onScopeDispose, type Ref, shallowRef } from 'vue';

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
