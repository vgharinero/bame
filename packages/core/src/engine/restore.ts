import { assertJson, jsonClone, omitUndefined } from '../store/json.js';
import { defaultRandomProvider, resolveRandomProvider } from './random.js';
import { startClock } from './turn-timeout.js';
import type {
	Game,
	GameResult,
	Match,
	MatchStatus,
	MoveMap,
	MoveRecord,
	PlayerRef,
	TurnState,
} from './types.js';

export interface RestoreMatchInput<TState = unknown, TConfig = unknown> {
	id?: string;
	lobbyId?: string;
	/** Player IDs in seat order (or the `PlayerRef`s of the original match). */
	players: readonly string[] | readonly PlayerRef[];
	config: TConfig;
	seed: string;
	rngState: number;
	/** Provider that produced `rngState`; the game's own when omitted or unavailable. */
	randomProviderId?: string;
	state: TState;
	turn: TurnState;
	status?: MatchStatus;
	result?: GameResult;
	history?: readonly MoveRecord[];
	/** Thinking time each player has left (default: full banks). */
	banks?: Record<string, number>;
	createdAt?: number;
	now?: number;
}

/**
 * Rebuild a `Match` from raw data without replaying its history (e.g. when
 * importing a snapshot whose moves no longer replay under the current rules).
 * Later moves are deterministic: the RNG continues from `seed` + `rngState`.
 */
export const restoreMatch = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	input: RestoreMatchInput<TState, TConfig>,
): Match<TState, TConfig> => {
	const players: PlayerRef[] = input.players.map((player, index) =>
		typeof player === 'string'
			? { id: player, index }
			: {
					id: player.id,
					index,
					...(player.userId && player.userId !== player.id
						? { userId: player.userId }
						: {}),
				},
	);
	if (
		new Set(players.map((p) => p.id)).size !== players.length ||
		new Set(players.map((p) => p.userId ?? p.id)).size !== players.length
	)
		throw new Error('Duplicate player IDs are not allowed');
	if (players.length < game.minPlayers || players.length > game.maxPlayers)
		throw new Error(
			`Game "${game.name}" requires between ${game.minPlayers} and ${game.maxPlayers} players (got ${players.length})`,
		);
	const { turn } = input;
	const current = players[turn.currentPlayerIndex];
	if (!current || current.id !== turn.currentPlayerId)
		throw new Error('Restored turn does not match the player list');
	if (!Number.isSafeInteger(input.rngState) || input.rngState < 0)
		throw new Error('rngState must be a non-negative integer');
	assertJson(input.state, 'state');
	assertJson(input.config, 'config');
	assertJson(input.result, 'result');
	const status = input.status ?? (input.result ? 'finished' : 'active');
	const history = jsonClone([...(input.history ?? [])]);
	const now = input.now ?? Date.now();
	const match: Match<TState, TConfig> = {
		id: input.id ?? globalThis.crypto.randomUUID(),
		...(input.lobbyId ? { lobbyId: input.lobbyId } : {}),
		rulesVersion: game.rulesVersion ?? '1',
		randomProviderId: (
			resolveRandomProvider(game, input.randomProviderId) ??
			game.randomProvider ??
			defaultRandomProvider
		).id,
		game: game.name,
		version: history.length + 1,
		status,
		players,
		config: jsonClone(input.config),
		state: jsonClone(input.state),
		turn: jsonClone(turn),
		...(input.result ? { result: jsonClone(input.result) } : {}),
		rngState: input.rngState,
		seed: input.seed,
		history,
		createdAt: input.createdAt ?? now,
		updatedAt: now,
		...(status === 'finished' ? { finishedAt: now } : {}),
	};
	return { ...match, ...omitUndefined(startClock(game, match, input.banks)) };
};
