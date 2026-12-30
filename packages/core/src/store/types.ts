import type { MatchStatus } from '../engine/types.js';

export type CollectionName = 'lobbies' | 'matches' | 'profiles';

export type Doc<T> = T & {
	id: string;
	version: number;
};

export class VersionConflictError extends Error {
	constructor(
		public readonly collection: CollectionName,
		public readonly id: string,
		public readonly expectedVersion: number,
		public readonly actualVersion?: number,
	) {
		super(
			`Version conflict in ${collection}/${id}: expected version ${expectedVersion}${
				actualVersion !== undefined ? `, got ${actualVersion}` : ''
			}`,
		);
		this.name = 'VersionConflictError';
	}
}

/**
 * Which matches to read. Without `dueBy`, the most recently updated come first.
 * `waitingForUserId` is only ever combined with `game`, and `dueBy` with no
 * other filter.
 */
export interface MatchQuery {
	/** Matches in which this user controls a seat now. */
	userId?: string;
	/** Active matches that wait for this user to act. */
	waitingForUserId?: string;
	status?: MatchStatus;
	game?: string;
	/** Active matches whose `deadline` is at or before this time, soonest first. */
	dueBy?: number;
	/** How many to return at most; all of them when absent. */
	limit?: number;
	/**
	 * Continue after this match, which may have changed or gone since: `at` is
	 * the `updatedAt` it had, or its `deadline` with `dueBy`. Matches with the
	 * same `at` need an order of their own (e.g. by ID) so none is skipped.
	 */
	after?: { at: number; id: string };
}

export interface Storage {
	commit(operations: readonly StorageOperation[]): Promise<void>;
	get<T>(collection: CollectionName, id: string): Promise<Doc<T> | null>;
	find<T>(collection: CollectionName, where?: Partial<T>): Promise<Doc<T>[]>;
	/**
	 * Optional: read only the matches `query` asks for, instead of `find` and
	 * filtering all of them in memory. Fewer than `limit` results mean there are
	 * no more. Check yours with `defineStorageContract`.
	 */
	findMatches?<T>(query: MatchQuery): Promise<Doc<T>[]>;
	create<T>(collection: CollectionName, doc: Doc<T>): Promise<void>;
	update<T>(
		collection: CollectionName,
		doc: Doc<T>,
		expectedVersion: number,
	): Promise<void>;
	delete(collection: CollectionName, id: string): Promise<void>;
}

export type Unsubscribe = () => void;

// biome-ignore lint/suspicious/noExplicitAny: heterogeneous batch docs
export type StorageOperation<T = any> =
	| { type: 'create'; collection: CollectionName; doc: Doc<T> }
	| {
			type: 'update';
			collection: CollectionName;
			doc: Doc<T>;
			expectedVersion: number;
	  }
	| {
			type: 'delete';
			collection: CollectionName;
			id: string;
			expectedVersion: number;
	  };

export interface SubscriptionOptions {
	/** Caller identity for private remote lobby subscriptions. Never inferred from previous calls. */
	userId?: string;
	onReady?: () => void | Promise<void>;
	onError?: (error: unknown) => void;
}

export interface Realtime {
	publish<TPayload = unknown>(
		channel: string,
		message: TPayload,
	): Promise<void>;
	subscribe<TPayload = unknown>(
		channel: string,
		callback: (message: TPayload) => void | Promise<void>,
		options?: SubscriptionOptions,
	): Unsubscribe;
}
