import { isAwaitingPlayer } from '../engine/turn.js';
import type { Match, PlayerRef } from '../engine/types.js';
import { compareStrings, omitUndefined } from './json.js';
import type { Doc, MatchQuery, Storage } from './types.js';

type IndexedMatch = Pick<
	Match,
	'id' | 'game' | 'status' | 'players' | 'turn' | 'updatedAt' | 'deadline'
>;

/** One list a match belongs to and its place in it. See `matchIndexEntries`. */
export interface MatchIndexEntry {
	key: string;
	/** What the list is sorted by: `updatedAt`, or `deadline` in the list of matches with one. */
	at: number;
}

const isMatchDoc = (doc: object): doc is IndexedMatch => {
	const { players, turn, updatedAt } = doc as Partial<Match>;
	return Array.isArray(players) && Boolean(turn) && Number.isFinite(updatedAt);
};

const userOf = (player: PlayerRef) => player.userId ?? player.id;

const awaitedUsers = (match: IndexedMatch): string[] =>
	match.players
		.filter((player) => isAwaitingPlayer(match, player.id))
		.map(userOf);

/** The deadline that still counts: only active matches run out of time. */
const dueAt = (match: IndexedMatch): number | undefined =>
	match.status === 'active' ? match.deadline : undefined;

/** `true` when `doc` is a match that `query` asks for, wherever its page starts. */
export function matchesQuery(doc: object, query: MatchQuery): boolean {
	if (!isMatchDoc(doc)) return false;
	const { userId, waitingForUserId, status, game, dueBy } = query;
	return (
		(status === undefined || doc.status === status) &&
		(game === undefined || doc.game === game) &&
		(userId === undefined || doc.players.some((p) => userOf(p) === userId)) &&
		(waitingForUserId === undefined ||
			awaitedUsers(doc).includes(waitingForUserId)) &&
		(dueBy === undefined || (dueAt(doc) ?? Number.POSITIVE_INFINITY) <= dueBy)
	);
}

/** Answer `query` from documents already in memory. */
export function selectMatches<T>(
	docs: readonly Doc<T>[],
	query: MatchQuery,
): Doc<T>[] {
	const { after, dueBy, limit } = query;
	const place = (doc: Doc<T>) => {
		const { id, updatedAt, deadline } = doc as unknown as IndexedMatch;
		return { id, at: dueBy === undefined ? updatedAt : (deadline as number) };
	};
	type Place = ReturnType<typeof place>;
	const compare = (a: Place, b: Place) =>
		(dueBy === undefined ? -1 : 1) *
		(a.at - b.at || compareStrings(a.id, b.id));
	return docs
		.filter(
			(doc) =>
				matchesQuery(doc, query) && (!after || compare(after, place(doc)) < 0),
		)
		.sort((a, b) => compare(place(a), place(b)))
		.slice(0, limit);
}

/**
 * Answer `query` by reading the whole collection: for storage that has no
 * `findMatches`, or whose index is not built yet.
 */
export async function scanMatches<T>(
	storage: Pick<Storage, 'find'>,
	query: MatchQuery,
): Promise<Doc<T>[]> {
	const { game, status, waitingForUserId, dueBy } = query;
	const activeOnly = waitingForUserId !== undefined || dueBy !== undefined;
	const where = omitUndefined({ game, status: activeOnly ? 'active' : status });
	return selectMatches(
		await storage.find<T>('matches', where as Partial<T>),
		query,
	);
}

const DUE_KEY = '["due"]';

const listKey = (
	by: 'all' | 'user' | 'waiting',
	userId: string | null,
	status: string | null,
	game: string | null,
) => JSON.stringify([by, userId, status, game]);

/**
 * Every list a match belongs to, so that an adapter answers any `MatchQuery`
 * with one ordered read of `matchQueryKey(query)`. Store the entries next to
 * the document, in the same transaction, and never return them with it.
 * Empty for documents that are not matches.
 */
export function matchIndexEntries(doc: object): MatchIndexEntry[] {
	if (!isMatchDoc(doc)) return [];
	const { game, status, updatedAt } = doc;
	const keys: string[] = [];
	for (const inGame of [null, game]) {
		for (const inStatus of [null, status]) {
			keys.push(listKey('all', null, inStatus, inGame));
			for (const player of doc.players)
				keys.push(listKey('user', userOf(player), inStatus, inGame));
		}
		for (const userId of awaitedUsers(doc))
			keys.push(listKey('waiting', userId, null, inGame));
	}
	const entries = keys.map((key) => ({ key, at: updatedAt }));
	const due = dueAt(doc);
	if (due !== undefined) entries.push({ key: DUE_KEY, at: due });
	return entries;
}

/** The list that answers `query`; see `matchIndexEntries`. */
export function matchQueryKey(query: MatchQuery): string {
	const { userId, waitingForUserId, status = null, game = null } = query;
	if (query.dueBy !== undefined) return DUE_KEY;
	if (waitingForUserId !== undefined)
		return listKey('waiting', waitingForUserId, null, game);
	return userId === undefined
		? listKey('all', null, status, game)
		: listKey('user', userId, status, game);
}
