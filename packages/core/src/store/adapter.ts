import type { CollectionName, Doc, Storage } from './types.js';

/** `true` when every defined field of `where` strictly equals the document's (the `find` filter contract). */
export function matchesWhere(doc: object, where?: object): boolean {
	return (
		!where ||
		Object.entries(where).every(
			([key, expected]) =>
				expected === undefined ||
				(doc as Record<string, unknown>)[key] === expected,
		)
	);
}

/**
 * Complete a storage adapter from its `commit`, `get` and `find`: `create`,
 * `update` and `delete` become single-operation commits, so every adapter
 * shares the same versioning and conflict semantics.
 */
export function withDocumentWrites<TStorage extends Storage = Storage>(
	adapter: Omit<TStorage, 'create' | 'update' | 'delete'>,
): TStorage {
	return {
		...adapter,
		create: <T>(collection: CollectionName, doc: Doc<T>) =>
			adapter.commit([{ type: 'create', collection, doc }]),
		update: <T>(
			collection: CollectionName,
			doc: Doc<T>,
			expectedVersion: number,
		) => adapter.commit([{ type: 'update', collection, doc, expectedVersion }]),
		async delete(collection: CollectionName, id: string) {
			const existing = await adapter.get(collection, id);
			if (existing)
				await adapter.commit([
					{ type: 'delete', collection, id, expectedVersion: existing.version },
				]);
		},
	} as TStorage;
}
