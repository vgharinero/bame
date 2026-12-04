import type { Game, Match } from '@bame/core';

// biome-ignore lint/suspicious/noExplicitAny: any game
type AnyGame = Game<any, any, any, any>;

export interface DevtoolsHistory {
	game: AnyGame;
	getMatch(): Promise<Match | null>;
	/** Replace the match (fork, import, scenario). */
	loadMatch(match: Match): Promise<void>;
}

/**
 * The history capability for a match of a local runtime created with
 * `createBame({ allowMatchLoad: true })`. Loaded matches keep `matchId`.
 * Throws when the runtime cannot load matches (a client, or no `allowMatchLoad`).
 */
export function runtimeHistory(
	game: AnyGame,
	matches: {
		getFull?(matchId: string): Promise<Match | null>;
		load?(match: Match): Promise<void>;
	},
	matchId: string,
): DevtoolsHistory {
	const { getFull, load } = matches;
	if (!getFull || !load)
		throw new Error(
			'runtimeHistory needs a local runtime created with createBame({ allowMatchLoad: true })',
		);
	return {
		game,
		getMatch: () => getFull.call(matches, matchId),
		loadMatch: (match) => load.call(matches, { ...match, id: matchId }),
	};
}
