import {
	type CollectionName,
	canonicalJson,
	type Doc,
	jsonClone,
	type MatchQuery,
	matchIndexEntries,
	matchQueryKey,
	type Storage,
	type StorageOperation,
	scanMatches,
	validateBatch,
	withDocumentWrites,
} from '@bame/core';

export interface FirestoreDocumentSnapLike {
	exists: boolean;
	data(): Record<string, unknown> | undefined;
}

export interface FirestoreDocRefLike {
	get(): Promise<FirestoreDocumentSnapLike>;
	set(data: Record<string, unknown>): Promise<unknown>;
	delete(): Promise<unknown>;
}

export interface FirestoreQueryLike {
	where(
		field: string,
		op: '==' | '<=' | 'array-contains',
		value: unknown,
	): FirestoreQueryLike;
	orderBy(field: string, direction?: 'asc' | 'desc'): FirestoreQueryLike;
	startAfter(...fieldValues: unknown[]): FirestoreQueryLike;
	limit(limit: number): FirestoreQueryLike;
	get(): Promise<{ docs: FirestoreDocumentSnapLike[] }>;
}

export interface FirestoreCollectionLike extends FirestoreQueryLike {
	doc(id: string): FirestoreDocRefLike;
}

export interface FirestoreTransactionLike {
	delete(ref: FirestoreDocRefLike): unknown;
	get(ref: FirestoreDocRefLike): Promise<FirestoreDocumentSnapLike>;
	set(ref: FirestoreDocRefLike, data: Record<string, unknown>): unknown;
}

export interface FirestoreLike {
	collection(name: string): FirestoreCollectionLike;
	runTransaction<T>(
		updateFn: (tx: FirestoreTransactionLike) => Promise<T>,
	): Promise<T>;
}

export interface FirestoreStorage extends Required<Storage> {
	/**
	 * Index the matches already stored and, from then on, let Firestore filter
	 * match lists; until it has succeeded once, every list reads the whole
	 * collection. Call it once, when the composite index exists and no server
	 * runs a version of this package without it. Safe to repeat.
	 * Returns how many matches it had to index.
	 */
	indexMatches(): Promise<number>;
}

/** Stored in every match, and removed from what this adapter returns. */
const INDEX_FIELD = 'bameIndex';

const DUE_KEY = matchQueryKey({ dueBy: 0 });

const matchIndexOf = (doc: object) => {
	const entries = matchIndexEntries(doc);
	const due = entries.find(({ key }) => key === DUE_KEY);
	return {
		keys: entries.flatMap(({ key }) => (key === DUE_KEY ? [] : [key])),
		...(due ? { deadline: due.at } : {}),
	};
};

/**
 * Firestore Storage adapter for Bame (`lobbies`, `matches`, `profiles` collections)
 * with transactional optimistic concurrency (`expectedVersion`).
 */
export const firestoreStorage = (db: FirestoreLike): FirestoreStorage => {
	const matches = () => db.collection('matches');
	const indexMarker = () => db.collection('bame_meta').doc('matchIndex');

	const toStored = (collection: CollectionName, doc: Doc<unknown>) =>
		collection === 'matches'
			? { ...doc, [INDEX_FIELD]: matchIndexOf(doc) }
			: doc;
	const fromStored = <T>(data: Record<string, unknown>): Doc<T> => {
		const { [INDEX_FIELD]: _, ...doc } = data;
		return structuredClone(doc) as Doc<T>;
	};
	const readAll = async <T>(query: FirestoreQueryLike): Promise<Doc<T>[]> =>
		(await query.get()).docs
			.map((snap) => snap.data())
			.filter((data): data is Record<string, unknown> => Boolean(data))
			.map((data) => fromStored<T>(data));

	const commit = async (operations: readonly StorageOperation[]) => {
		const ops = jsonClone(operations);
		const refs = ops.map((op) =>
			db
				.collection(op.collection)
				.doc(op.type === 'delete' ? op.id : op.doc.id),
		);
		await db.runTransaction(async (tx) => {
			const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
			validateBatch(
				ops,
				snapshots.map((snap) =>
					snap.exists ? (snap.data() as Doc<unknown>) : null,
				),
			);
			ops.forEach((op, i) => {
				if (op.type === 'delete') tx.delete(refs[i]);
				else tx.set(refs[i], toStored(op.collection, op.doc));
			});
		});
	};

	const find = async <T>(
		collection: CollectionName,
		where?: Partial<T>,
	): Promise<Doc<T>[]> => {
		let query: FirestoreQueryLike = db.collection(collection);
		for (const [key, value] of Object.entries(where ?? {}))
			if (value !== undefined) query = query.where(key, '==', value);
		return readAll<T>(query);
	};

	const findIndexed = async <T>(query: MatchQuery): Promise<Doc<T>[]> => {
		const { dueBy, after, limit } = query;
		let ordered: FirestoreQueryLike =
			dueBy === undefined
				? matches()
						.where(
							`${INDEX_FIELD}.keys`,
							'array-contains',
							matchQueryKey(query),
						)
						.orderBy('updatedAt', 'desc')
						.orderBy('__name__', 'desc')
				: matches()
						.where(`${INDEX_FIELD}.deadline`, '<=', dueBy)
						.orderBy(`${INDEX_FIELD}.deadline`, 'asc')
						.orderBy('__name__', 'asc');
		if (after) ordered = ordered.startAfter(after.at, after.id);
		if (limit !== undefined) ordered = ordered.limit(limit);
		return readAll<T>(ordered);
	};

	const isUpToDate = (stored: Record<string, unknown>) =>
		canonicalJson(stored[INDEX_FIELD]) === canonicalJson(matchIndexOf(stored));

	let indexed = false;
	const isIndexed = async () => {
		indexed ||= (await indexMarker().get()).exists;
		return indexed;
	};

	return withDocumentWrites<FirestoreStorage>({
		commit,
		find,
		async get<T>(
			collection: CollectionName,
			id: string,
		): Promise<Doc<T> | null> {
			const snap = await db.collection(collection).doc(id).get();
			const data = snap.exists ? snap.data() : undefined;
			return data ? fromStored<T>(data) : null;
		},

		findMatches: async <T>(query: MatchQuery): Promise<Doc<T>[]> =>
			(await isIndexed())
				? findIndexed<T>(query)
				: scanMatches<T>({ find }, query),

		async indexMatches() {
			// Rejects here, with a link that creates it, when an index is missing.
			await findIndexed({ limit: 1 });
			await findIndexed({ dueBy: 0, limit: 1 });
			let changed = 0;
			const byId = matches().orderBy('__name__', 'asc').limit(100);
			let page = byId;
			for (;;) {
				const docs = (await page.get()).docs.map(
					(snap) => snap.data() as Doc<Record<string, unknown>>,
				);
				await Promise.all(
					docs.map(async (doc) => {
						if (isUpToDate(doc)) return;
						const ref = matches().doc(doc.id);
						await db.runTransaction(async (tx) => {
							const current = (await tx.get(ref)).data();
							if (current)
								tx.set(ref, toStored('matches', fromStored(current)));
						});
						changed += 1;
					}),
				);
				const last = docs.at(-1);
				if (!last) break;
				page = byId.startAfter(last.id);
			}
			await indexMarker().set({ indexed: true });
			return changed;
		},
	});
};
