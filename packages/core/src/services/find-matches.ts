import type { Match } from '../engine/index.js';
import {
	type Doc,
	type MatchQuery,
	type Storage,
	scanMatches,
} from '../store/index.js';

/** Matches `query` asks for, read by the database when the storage can. */
export const findMatches = (
	storage: Storage,
	query: MatchQuery,
): Promise<Doc<Match>[]> =>
	storage.findMatches
		? storage.findMatches<Match>(query)
		: scanMatches<Match>(storage, query);
