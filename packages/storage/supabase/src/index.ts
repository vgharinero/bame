import {
	type CollectionName,
	type Doc,
	jsonClone,
	type MatchQuery,
	matchesWhere,
	type Realtime,
	type Storage,
	type StorageOperation,
	type SubscriptionOptions,
	scanMatches,
	type Unsubscribe,
	VersionConflictError,
	validateBatch,
} from '@bame/core';

interface SupabaseRow {
	id: string;
	version: number;
	data: unknown;
}

/** The part of a `select` query builder that the adapter uses. */
export interface SupabaseSelectLike
	extends PromiseLike<{
		data: SupabaseRow[] | null;
		error: { message: string; code?: string } | null;
	}> {
	eq(column: string, value: unknown): SupabaseSelectLike;
	gt(column: string, value: unknown): SupabaseSelectLike;
	lte(column: string, value: unknown): SupabaseSelectLike;
	contains(column: string, value: string): SupabaseSelectLike;
	or(filters: string): SupabaseSelectLike;
	order(column: string, options?: { ascending?: boolean }): SupabaseSelectLike;
	limit(count: number): SupabaseSelectLike;
	maybeSingle(): PromiseLike<{
		data: SupabaseRow | null;
		error: { message: string; code?: string } | null;
	}>;
}

/**
 * Minimal structural interface matching `@supabase/supabase-js` `SupabaseClient`
 * so `@bame/storage-supabase` works with any `@supabase/supabase-js` v2 client
 * using only the three standard tables (`lobbies`, `matches`, `profiles`).
 */
export interface SupabaseClientLike {
	from(table: string): {
		select(columns?: string): SupabaseSelectLike;
		insert(row: Record<string, unknown>): PromiseLike<{
			error: { message: string; code?: string } | null;
		}>;
		update(row: Record<string, unknown>): {
			eq(
				col1: string,
				val1: unknown,
			): {
				eq(
					col2: string,
					val2: unknown,
				): {
					select(columns?: string): PromiseLike<{
						data: unknown[] | null;
						error: { message: string } | null;
					}>;
				};
			};
		};
		delete(): {
			eq(
				column: string,
				value: unknown,
			): PromiseLike<{ error: { message: string } | null }>;
		};
	};
	channel(
		name: string,
		options?: { config: { private: boolean } },
	): {
		on(
			type: 'broadcast',
			filter: { event: string },
			callback: (payload: { payload: unknown }) => void,
		): {
			subscribe(callback?: (status: string, error?: Error) => void): unknown;
		};
		send(message: {
			type: 'broadcast';
			event: string;
			payload: unknown;
		}): PromiseLike<unknown>;
		unsubscribe(): PromiseLike<unknown>;
	};
}

export interface SupabaseAuthClientLike {
	auth: {
		getUser(jwt: string): PromiseLike<{
			data: { user: { id: string } | null };
			error: unknown;
		}>;
	};
}

/** Extract a Bearer token from the `Authorization` header (case-insensitive). */
export function extractBearerToken(request: Request): string | null {
	const auth = request.headers.get('authorization');
	return auth?.match(/^Bearer\s+(\S+)\s*$/i)?.[1] ?? null;
}

/**
 * Create a `getUserId` callback for `createBameHandler` that verifies Supabase
 * bearer JWTs using the provided client.
 */
export const createSupabaseUserResolver =
	(client: SupabaseAuthClientLike) =>
	async (request: Request): Promise<string | null> => {
		const token = extractBearerToken(request);
		if (!token) return null;
		const { data, error } = await client.auth.getUser(token);
		if (error || !data.user) return null;
		return data.user.id;
	};

/**
 * Rows asked for at a time, because the API silently cuts longer answers
 * ("Max rows" in the project's API settings, 1000 by default).
 */
const PAGE_ROWS = 500;

/** Postgres error for a column that does not exist. */
const UNDEFINED_COLUMN = '42703';

/** `value` between double quotes, as array literals and `or` filters expect. */
const quoted = (value: string) => `"${value.replace(/[\\"]/g, '\\$&')}"`;

/**
 * Supabase Storage adapter for Bame (`lobbies`, `matches`, `profiles` tables).
 * Each table requires columns: `(id text primary key, version integer not null, data jsonb not null)`.
 * The README's SQL also adds the generated `match_*` columns to `matches`, with
 * which Postgres filters match lists; without them, every list reads the table.
 */
export const supabaseStorage = (
	client: SupabaseClientLike,
): Required<Storage> => {
	const getDoc = async <T>(
		collection: CollectionName,
		id: string,
	): Promise<Doc<T> | null> => {
		const { data, error } = await client
			.from(collection)
			.select('id, version, data')
			.eq('id', id)
			.maybeSingle();

		if (error) {
			throw new Error(`Supabase get error in ${collection}: ${error.message}`);
		}
		if (!data) return null;

		return {
			...(data.data as T),
			id: data.id,
			version: data.version,
		};
	};

	const createDoc = async <T>(
		collection: CollectionName,
		doc: Doc<T>,
	): Promise<void> => {
		const payload = jsonClone(doc);
		const { error } = await client.from(collection).insert({
			id: payload.id,
			version: payload.version,
			data: payload,
		});
		if (error) {
			if (
				error.code === '23505' ||
				error.message.toLowerCase().includes('duplicate')
			) {
				throw new VersionConflictError(collection, doc.id, 0);
			}
			throw new Error(
				`Supabase create error in ${collection}: ${error.message}`,
			);
		}
	};

	const updateDoc = async <T>(
		collection: CollectionName,
		doc: Doc<T>,
		expectedVersion: number,
	): Promise<void> => {
		const payload = jsonClone(doc);
		const { data, error } = await client
			.from(collection)
			.update({
				version: payload.version,
				data: payload,
			})
			.eq('id', payload.id)
			.eq('version', expectedVersion)
			.select('id');

		if (error) {
			throw new Error(
				`Supabase update error in ${collection}: ${error.message}`,
			);
		}
		if (!data || data.length === 0) {
			throw new VersionConflictError(collection, doc.id, expectedVersion);
		}
	};

	const deleteDoc = async (
		collection: CollectionName,
		id: string,
	): Promise<void> => {
		const { error } = await client.from(collection).delete().eq('id', id);
		if (error) {
			throw new Error(
				`Supabase delete error in ${collection}: ${error.message}`,
			);
		}
	};

	const commit = async (
		operations: readonly StorageOperation[],
	): Promise<void> => {
		if (operations.length === 0) return;
		const ops = jsonClone(operations);
		const existing = await Promise.all(
			ops.map((op) =>
				getDoc(op.collection, op.type === 'delete' ? op.id : op.doc.id),
			),
		);
		validateBatch(ops, existing);

		const applied: Array<() => Promise<void>> = [];
		try {
			for (const [i, op] of ops.entries()) {
				const prev = existing[i];
				if (op.type === 'create') {
					await createDoc(op.collection, op.doc);
					applied.push(() => deleteDoc(op.collection, op.doc.id));
				} else if (op.type === 'update') {
					await updateDoc(op.collection, op.doc, op.expectedVersion);
					if (prev) {
						applied.push(async () => {
							await client
								.from(op.collection)
								.update({ version: prev.version, data: prev })
								.eq('id', prev.id)
								.eq('version', op.doc.version)
								.select('id');
						});
					}
				} else {
					await deleteDoc(op.collection, op.id);
					if (prev) {
						applied.push(async () => {
							await client.from(op.collection).insert({
								id: prev.id,
								version: prev.version,
								data: prev,
							});
						});
					}
				}
			}
		} catch (err) {
			for (const undo of applied.reverse()) {
				try {
					await undo();
				} catch {
					// Best-effort rollback
				}
			}
			throw err;
		}
	};

	const toDocs = <T>(rows: SupabaseRow[]): Doc<T>[] =>
		rows.map(({ id, version, data }) => ({ ...(data as T), id, version }));

	const find = async <T>(
		collection: CollectionName,
		where?: Partial<T>,
	): Promise<Doc<T>[]> => {
		const docs: Doc<T>[] = [];
		for (;;) {
			let query = client.from(collection).select('id, version, data');
			const last = docs.at(-1);
			if (last) query = query.gt('id', last.id);
			const { data, error } = await query.order('id').limit(PAGE_ROWS);
			if (error)
				throw new Error(
					`Supabase find error in ${collection}: ${error.message}`,
				);
			const rows = data ?? [];
			docs.push(...toDocs<T>(rows));
			if (rows.length < PAGE_ROWS) break;
		}
		return docs.filter((doc) => matchesWhere(doc, where));
	};

	const selectMatchPage = (query: MatchQuery, limit: number) => {
		const { userId, waitingForUserId, status, game, dueBy, after } = query;
		let rows = client.from('matches').select('id, version, data');
		if (userId !== undefined)
			rows = rows.contains('match_users', `{${quoted(userId)}}`);
		if (waitingForUserId !== undefined)
			rows = rows.contains('match_awaited', `{${quoted(waitingForUserId)}}`);
		if (status !== undefined) rows = rows.eq('data->>status', status);
		if (game !== undefined) rows = rows.eq('data->>game', game);
		if (dueBy !== undefined) rows = rows.lte('match_deadline', dueBy);
		const [column, past] =
			dueBy === undefined
				? ['match_updated_at', 'lt']
				: ['match_deadline', 'gt'];
		if (after)
			rows = rows.or(
				`${column}.${past}.${after.at},and(${column}.eq.${after.at},id.${past}.${quoted(after.id)})`,
			);
		const ascending = dueBy !== undefined;
		return rows
			.order(column, { ascending })
			.order('id', { ascending })
			.limit(limit);
	};

	let warned = false;
	const findMatches = async <T>(query: MatchQuery): Promise<Doc<T>[]> => {
		const { limit = Number.POSITIVE_INFINITY } = query;
		const found: Doc<T>[] = [];
		let { after } = query;
		while (found.length < limit) {
			const wanted = Math.min(limit - found.length, PAGE_ROWS);
			const { data, error } = await selectMatchPage(
				{ ...query, after },
				wanted,
			);
			if (error?.code === UNDEFINED_COLUMN) {
				if (!warned)
					console.warn(
						'[bame] The "matches" table has no "match_*" columns, so every match list reads all of it. Run the SQL in the README of @bame/storage-supabase.',
					);
				warned = true;
				return scanMatches<T>({ find }, query);
			}
			if (error)
				throw new Error(`Supabase find error in matches: ${error.message}`);
			const page = toDocs<T>(data ?? []);
			found.push(...page);
			const last = page.at(-1) as unknown as
				| { id: string; updatedAt: number; deadline: number }
				| undefined;
			if (!last || page.length < wanted) break;
			after = {
				id: last.id,
				at: query.dueBy === undefined ? last.updatedAt : last.deadline,
			};
		}
		return found;
	};

	return {
		commit,
		get: getDoc,
		find,
		findMatches,
		create: createDoc,
		update: updateDoc,
		delete: deleteDoc,
	};
};

/**
 * Supabase Realtime Broadcast adapter for Bame.
 */
export const supabaseRealtime = (client: SupabaseClientLike): Realtime => ({
	async publish<TPayload = unknown>(
		channelName: string,
		message: TPayload,
	): Promise<void> {
		const ch = client.channel(channelName, { config: { private: true } });
		const result = await ch.send({
			type: 'broadcast',
			event: 'bame:snapshot',
			payload: message,
		});
		await ch.unsubscribe();
		if (result !== undefined && result !== 'ok') {
			throw new Error('Realtime publish failed');
		}
	},

	subscribe<TPayload = unknown>(
		channelName: string,
		callback: (message: TPayload) => void | Promise<void>,
		options?: SubscriptionOptions,
	): Unsubscribe {
		const ch = client.channel(channelName, { config: { private: true } });
		ch.on('broadcast', { event: 'bame:snapshot' }, (envelope) => {
			void Promise.resolve()
				.then(() => callback(envelope.payload as TPayload))
				.catch((error) => options?.onError?.(error));
		}).subscribe((status, error) => {
			if (status === 'SUBSCRIBED') {
				void Promise.resolve()
					.then(() => options?.onReady?.())
					.catch((err) => options?.onError?.(err));
			} else if (
				status === 'CHANNEL_ERROR' ||
				status === 'TIMED_OUT' ||
				status === 'CLOSED'
			) {
				options?.onError?.(error ?? new Error(status));
			}
		});

		return () => {
			void ch.unsubscribe();
		};
	},
});
