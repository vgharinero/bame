import { assertJson, jsonClone, omitUndefined } from '../store/json.js';
import { BameError, type ErrorResult, errorResult } from './errors.js';
import {
	endTurn as createEndTurnDirective,
	invalid as createInvalidMove,
	keepTurn as createKeepTurnDirective,
	isInvalidMove,
	isTurnDirective,
} from './invalid.js';
import { defaultRandomProvider, resolveRandomProvider } from './random.js';
import { isTurnAllowed } from './turn.js';
import type {
	Game,
	GameNotification,
	GameNotificationInput,
	Match,
	MatchView,
	MoveArgs,
	MoveMap,
	MoveRecord,
	PlayerRef,
	TurnOptions,
	TurnState,
} from './types.js';

export interface CreateMatchOptions<TConfig = undefined> {
	id?: string;
	players: string[];
	config?: TConfig;
	/** Must be unguessable in real matches (default: a random UUID). */
	seed?: string;
	/** Recreate a match recorded with this provider (default: the game's own). */
	randomProviderId?: string;
	now?: number;
}

export type ApplyMoveOutcome<TState = unknown, TConfig = unknown> =
	| {
			ok: true;
			match: Match<TState, TConfig>;
			notifications: GameNotification[];
	  }
	| ErrorResult;

const generateId = (): string => globalThis.crypto.randomUUID();

/** `true` when `userId` holds a seat in `match`. */
export const isMatchPlayer = (
	match: Pick<Match, 'players'>,
	userId: string | null | undefined,
): boolean => userId != null && match.players.some((p) => p.id === userId);

export const createMatch = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	options: CreateMatchOptions<TConfig>,
): Match<TState, TConfig> => {
	const {
		id = generateId(),
		players: playerIds,
		config = undefined as TConfig,
		seed = generateId(),
		randomProviderId,
		now = Date.now(),
	} = options;

	if (
		playerIds.length < game.minPlayers ||
		playerIds.length > game.maxPlayers
	) {
		throw new Error(
			`Game "${game.name}" requires between ${game.minPlayers} and ${game.maxPlayers} players (got ${playerIds.length})`,
		);
	}

	const uniqueIds = new Set(playerIds);
	if (uniqueIds.size !== playerIds.length) {
		throw new Error('Duplicate player IDs are not allowed');
	}

	const players: PlayerRef[] = playerIds.map((playerId, index) => ({
		id: playerId,
		index,
	}));

	assertJson(config, 'config');
	const configError = game.validateConfig?.(config);
	if (configError)
		throw typeof configError === 'string'
			? new Error(configError)
			: new BameError(configError);
	const provider = resolveRandomProvider(game, randomProviderId);
	if (!provider) throw new Error('Incompatible game rules or random provider');
	const random = provider.create(seed);
	const initialState = jsonClone(
		game.setup({
			players: structuredClone(players),
			config: structuredClone(config),
			random,
		}),
	);

	const turn: TurnState = {
		number: 1,
		currentPlayerId: players[0].id,
		currentPlayerIndex: 0,
		movesMade: 0,
	};

	return {
		id,
		rulesVersion: game.rulesVersion ?? '1',
		randomProviderId: provider.id,
		game: game.name,
		version: 1,
		status: 'active',
		players,
		config: jsonClone(config),
		state: initialState,
		turn,
		rngState: random.getCursor(),
		seed,
		history: [],
		createdAt: now,
		updatedAt: now,
	};
};

const ELIMINATED: ErrorResult = {
	ok: false,
	error: 'Player has been eliminated',
	code: 'PLAYER_ELIMINATED',
};

/** Shared precondition for every match action: active match, seated (and, by default, not eliminated) actor. */
function checkActor<TPlayer extends { id: string }>(
	match: {
		status: string;
		players: TPlayer[];
		turn: { eliminated?: string[] };
	},
	userId: string,
	{ allowEliminated = false } = {},
): ErrorResult | { ok: true; player: TPlayer } {
	if (match.status !== 'active')
		return {
			ok: false,
			error: 'Match is already finished',
			code: 'MATCH_FINISHED',
		};
	const player = match.players.find((p) => p.id === userId);
	if (!player)
		return {
			ok: false,
			error: 'You are not a player in this match',
			code: 'NOT_A_PLAYER',
		};
	if (!allowEliminated && match.turn.eliminated?.includes(userId))
		return ELIMINATED;
	return { ok: true, player };
}

export const applyMove = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
	K extends keyof TMoves & string = keyof TMoves & string,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	userId: string,
	moveName: K,
	args: MoveArgs<TMoves[K]>,
	now: number = Date.now(),
): ApplyMoveOutcome<TState, TConfig> => {
	const actor = checkActor(match, userId);
	if (!actor.ok) return actor;
	const { player } = actor;

	const provider = resolveRandomProvider(game, match.randomProviderId);
	if (match.rulesVersion !== (game.rulesVersion ?? '1') || !provider)
		return {
			ok: false,
			error: 'Incompatible game rules or random provider',
			code: 'INCOMPATIBLE_RULES',
		};
	const handler = Object.hasOwn(game.moves, moveName)
		? game.moves[moveName]
		: undefined;
	if (typeof handler !== 'function') {
		return {
			ok: false,
			error: `Unknown move "${moveName}"`,
			code: 'UNKNOWN_MOVE',
		};
	}

	const isOutOfTurn = match.turn.currentPlayerId !== userId;
	const isFreeMove = Boolean(game.turn?.freeMoves?.includes(moveName));
	if (
		!isTurnAllowed(game.turn as TurnOptions<string> | undefined, moveName, {
			state: match.state,
			playerId: userId,
			turn: match.turn,
		})
	)
		return { ok: false, error: 'Not your turn', code: 'NOT_YOUR_TURN' };

	try {
		assertJson(args, 'args');
	} catch {
		return {
			ok: false,
			error: 'Move arguments must be JSON-compatible',
			code: 'INVALID_ARGUMENTS',
		};
	}
	const argsError = game.validateArgs?.(moveName, args);
	if (argsError) return errorResult(argsError);

	const workingState = structuredClone(match.state);
	const clonedArgs = structuredClone(args);
	const random = provider.create(match.seed, match.rngState);

	const movesPerTurn = game.turn?.movesPerTurn ?? 1;
	// Free moves and out-of-turn moves do not consume one of the turn owner's moves.
	const countsAsTurnMove = !isOutOfTurn && !isFreeMove;
	const nextMovesMade = countsAsTurnMove
		? match.turn.movesMade + 1
		: match.turn.movesMade;

	// If an out-of-turn player makes an allowed out-of-turn move (e.g. accepting a trade
	// or a forced discard), keep the turn on the current turn owner by default.
	let shouldEndTurn = countsAsTurnMove ? nextMovesMade >= movesPerTurn : false;
	let explicitNextPlayerId: string | undefined;
	let nextWaitingFor: string[] | undefined = match.turn.waitingFor
		? [...match.turn.waitingFor]
		: undefined;
	const nextEliminated: string[] = match.turn.eliminated
		? [...match.turn.eliminated]
		: [];
	let invalidEliminatedPlayerId: string | undefined;
	const pendingNotifications: GameNotification[] = [];

	const ctx = {
		state: workingState,
		player: { ...player },
		players: structuredClone(match.players),
		turn: structuredClone(match.turn),
		config: structuredClone(match.config),
		random,
		endTurn: (nextPlayerId?: string) => {
			shouldEndTurn = true;
			explicitNextPlayerId = nextPlayerId;
			return createEndTurnDirective(nextPlayerId);
		},
		keepTurn: () => {
			shouldEndTurn = false;
			explicitNextPlayerId = undefined;
			return createKeepTurnDirective();
		},
		invalid: (reason: string) => createInvalidMove(reason),
		notify: <TData = unknown>(input: GameNotificationInput<TData>) => {
			let recipients: string[];
			if (input.to === 'all') {
				recipients = match.players.map((p) => p.id);
			} else if (input.to === 'opponents') {
				recipients = match.players
					.filter((p) => p.id !== userId)
					.map((p) => p.id);
			} else if (typeof input.to === 'string') {
				recipients = [input.to];
			} else {
				recipients = [...input.to];
			}

			pendingNotifications.push({
				id: generateId(),
				matchId: match.id,
				game: match.game,
				fromPlayerId: userId,
				toPlayerIds: recipients,
				type: input.type,
				message: input.message,
				data:
					input.data !== undefined ? structuredClone(input.data) : undefined,
				timestamp: now,
			});
		},
		waitFor: (
			target: string | readonly string[] | 'opponents' | 'all' | null,
		) => {
			if (target === null) {
				nextWaitingFor = undefined;
				return;
			}
			let ids: string[];
			if (target === 'all') {
				ids = match.players
					.filter((p) => !nextEliminated.includes(p.id))
					.map((p) => p.id);
			} else if (target === 'opponents') {
				ids = match.players
					.filter((p) => p.id !== userId && !nextEliminated.includes(p.id))
					.map((p) => p.id);
			} else if (typeof target === 'string') {
				ids = [target];
			} else {
				ids = [...target];
			}
			const eligibleIds = ids.filter((id) => !nextEliminated.includes(id));
			nextWaitingFor = eligibleIds.length > 0 ? eligibleIds : undefined;
			// Waiting on players during a turn implicitly keeps the current turn open
			if (nextWaitingFor) {
				shouldEndTurn = false;
			}
		},
		eliminate: (playerId: string) => {
			if (!match.players.some((p) => p.id === playerId)) {
				invalidEliminatedPlayerId = playerId;
				return;
			}
			if (!nextEliminated.includes(playerId)) {
				nextEliminated.push(playerId);
			}
			if (nextWaitingFor) {
				const filtered = nextWaitingFor.filter((id) => id !== playerId);
				nextWaitingFor = filtered.length > 0 ? filtered : undefined;
			}
		},
	};

	const returned = handler(ctx, ...clonedArgs);

	if (isInvalidMove(returned)) {
		return {
			ok: false,
			error: returned.reason,
			...omitUndefined({ code: returned.code, params: returned.params }),
		};
	}

	if (isTurnDirective(returned)) {
		if (returned.action === 'keep') {
			shouldEndTurn = false;
			explicitNextPlayerId = undefined;
		} else {
			shouldEndTurn = true;
			if (returned.nextPlayerId !== undefined) {
				explicitNextPlayerId = returned.nextPlayerId;
			}
		}
	}

	if (explicitNextPlayerId !== undefined) {
		const targetExists = match.players.some(
			(p) => p.id === explicitNextPlayerId,
		);
		if (!targetExists) {
			return {
				ok: false,
				error: `Unknown next player "${explicitNextPlayerId}"`,
				code: 'UNKNOWN_PLAYER',
				params: { playerId: explicitNextPlayerId },
			};
		}
		if (nextEliminated.includes(explicitNextPlayerId)) {
			return {
				ok: false,
				error: `Player "${explicitNextPlayerId}" has been eliminated`,
				code: 'PLAYER_ELIMINATED',
				params: { playerId: explicitNextPlayerId },
			};
		}
	}

	if (invalidEliminatedPlayerId !== undefined) {
		return {
			ok: false,
			error: `Unknown eliminated player "${invalidEliminatedPlayerId}"`,
			code: 'UNKNOWN_PLAYER',
			params: { playerId: invalidEliminatedPlayerId },
		};
	}

	const nextState = (
		returned !== undefined && !isTurnDirective(returned)
			? returned
			: workingState
	) as TState;

	assertJson(nextState, 'state');
	const rawEndResult = game.endIf?.({
		state: structuredClone(nextState),
		player: { ...player },
		players: structuredClone(match.players),
		turn: {
			...structuredClone(match.turn),
			movesMade: nextMovesMade,
			...(nextEliminated.length > 0 ? { eliminated: [...nextEliminated] } : {}),
		},
		config: structuredClone(match.config),
	});
	const allEliminated = match.players.every((p) =>
		nextEliminated.includes(p.id),
	);
	const rawOutcome =
		rawEndResult &&
		'draw' in rawEndResult &&
		rawEndResult.draw === false &&
		!('winner' in rawEndResult)
			? undefined
			: rawEndResult;
	const endResult =
		rawOutcome ??
		(allEliminated
			? {
					winner: null,
					draw: true,
					reason: 'All players eliminated',
					rankings: buildPlacementRankings(
						match.players.map((p) => p.id),
						nextEliminated,
					),
				}
			: undefined);

	const eliminatedField =
		nextEliminated.length > 0 ? { eliminated: nextEliminated } : {};
	const currentWasEliminated = nextEliminated.includes(
		match.turn.currentPlayerId,
	);
	let nextTurn: TurnState;
	if (endResult) {
		nextTurn = {
			number: match.turn.number,
			currentPlayerId: match.turn.currentPlayerId,
			currentPlayerIndex: match.turn.currentPlayerIndex,
			movesMade: nextMovesMade,
			...eliminatedField,
		};
	} else if (shouldEndTurn || (currentWasEliminated && !nextWaitingFor)) {
		const nextIndex =
			explicitNextPlayerId !== undefined
				? match.players.findIndex((p) => p.id === explicitNextPlayerId)
				: nextActivePlayerIndex(
						match.players,
						match.turn.currentPlayerIndex,
						nextEliminated,
					);
		nextTurn = {
			number: match.turn.number + 1,
			currentPlayerIndex: nextIndex,
			currentPlayerId: match.players[nextIndex].id,
			movesMade: 0,
			...eliminatedField,
		};
	} else {
		nextTurn = {
			number: match.turn.number,
			currentPlayerId: match.turn.currentPlayerId,
			currentPlayerIndex: match.turn.currentPlayerIndex,
			movesMade: nextMovesMade,
			...(nextWaitingFor ? { waitingFor: nextWaitingFor } : {}),
			...eliminatedField,
		};
	}

	assertJson(endResult, 'result');
	const nextMatch: Match<TState, TConfig> = {
		...match,
		version: match.version + 1,
		status: endResult ? 'finished' : 'active',
		state: jsonClone(nextState),
		turn: nextTurn,
		result: endResult,
		rngState: random.getCursor(),
		history: [
			...match.history,
			{
				turn: match.turn.number,
				playerId: userId,
				move: moveName,
				args: clonedArgs,
				timestamp: now,
			},
		],
		updatedAt: now,
		finishedAt: endResult ? now : undefined,
	};

	return {
		ok: true,
		match: nextMatch,
		notifications: pendingNotifications,
	};
};

export const viewFor = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	playerId: string | null,
): MatchView<TView> => {
	const clonedState = structuredClone(match.state);
	const viewState = game.view
		? game.view({
				state: clonedState,
				playerId,
				players: structuredClone(match.players),
				turn: structuredClone(match.turn),
				config: structuredClone(match.config),
			})
		: (clonedState as unknown as TView);

	return {
		id: match.id,
		game: match.game,
		version: match.version,
		status: match.status,
		players: structuredClone(match.players),
		playerId,
		state: viewState,
		turn: structuredClone(match.turn),
		result: match.result ? structuredClone(match.result) : undefined,
		createdAt: match.createdAt,
		updatedAt: match.updatedAt,
		finishedAt: match.finishedAt,
	};
};

/**
 * Dry-run a move against a `Match` or `MatchView` without mutating or persisting anything.
 * Useful in UI code to check why a move would be rejected.
 */
export const validateMove = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
	K extends keyof TMoves & string = keyof TMoves & string,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	matchOrView: Match<TState, TConfig> | MatchView<TState>,
	userId: string,
	moveName: K,
	args: MoveArgs<TMoves[K]>,
): { ok: true } | ErrorResult => {
	if (matchOrView.turn.eliminated?.includes(userId)) return ELIMINATED;
	if ('rngState' in matchOrView) {
		const outcome = applyMove(game, matchOrView, userId, moveName, args);
		return outcome.ok ? { ok: true } : outcome;
	}

	if (game.checkMove) {
		if (
			!isTurnAllowed(game.turn as TurnOptions<string> | undefined, moveName, {
				state: matchOrView.state,
				playerId: userId,
				turn: matchOrView.turn,
			})
		)
			return { ok: false, error: 'Not your turn', code: 'NOT_YOUR_TURN' };
		const res = game.checkMove(
			matchOrView as unknown as MatchView<TView>,
			moveName,
			args,
		);
		return res === 'denied'
			? { ok: false, error: 'Move denied by checkMove', code: 'MOVE_DENIED' }
			: { ok: true };
	}

	if (game.view) {
		return {
			ok: false,
			error:
				'Authoritative validation requires a full match; define checkMove for projected views',
		};
	}

	const provider = game.randomProvider ?? defaultRandomProvider;
	const syntheticMatch: Match<TState, TConfig> = {
		...matchOrView,
		rulesVersion: game.rulesVersion ?? '1',
		randomProviderId: provider.id,
		config: undefined as TConfig,
		rngState: 0,
		seed: 'dry-run-seed',
		history: [],
	};
	const outcome = applyMove(game, syntheticMatch, userId, moveName, args);
	return outcome.ok ? { ok: true } : outcome;
};

/**
 * Returns `true` if `userId` can legally execute `moveName` with `args` right now.
 * Ideal for disabling or highlighting buttons in React / Console UIs without duplicating rules.
 */
export const canMove = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
	K extends keyof TMoves & string = keyof TMoves & string,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	matchOrView: Match<TState, TConfig> | MatchView<TState>,
	userId: string,
	moveName: K,
	...args: MoveArgs<TMoves[K]>
): boolean => validateMove(game, matchOrView, userId, moveName, args).ok;

/** The match right after setup, rebuilt from its id, players, config, seed, random provider and `createdAt`. */
export const initialMatch = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Pick<
		Match<TState, TConfig>,
		'id' | 'players' | 'config' | 'seed' | 'createdAt'
	> & { randomProviderId?: string },
): Match<TState, TConfig> =>
	createMatch(game, {
		id: match.id,
		players: match.players.map((p) => p.id),
		config: match.config,
		seed: match.seed,
		randomProviderId: match.randomProviderId,
		now: match.createdAt,
	});

/** Apply one recorded move (player, move, args, timestamp) to `match`. */
export const applyRecord = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	record: MoveRecord,
): ApplyMoveOutcome<TState, TConfig> =>
	applyMove(
		game,
		match,
		record.playerId,
		record.move as keyof TMoves & string,
		record.args as MoveArgs<TMoves[keyof TMoves & string]>,
		record.timestamp,
	);

/** Apply `records` in order from `start`; throws on the first move that no longer applies. */
export const applyRecords = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	start: Match<TState, TConfig>,
	records: readonly MoveRecord[],
): Match<TState, TConfig> => {
	let current = start;
	records.forEach((record, index) => {
		const outcome = applyRecord(game, current, record);
		if (!outcome.ok)
			throw new Error(
				`Failed to replay move #${index + 1} ("${record.move}"): ${outcome.error}`,
			);
		current = outcome.match;
	});
	return current;
};

/**
 * Deterministically reconstruct a `Match` from its initial `seed` and `history`
 * up to `upToMoveCount` moves (defaults to full history).
 * Powers both move-by-move match replay scrubbers and deterministic `undoMove`.
 */
export const replayMatch = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	upToMoveCount: number = match.history.length,
): Match<TState, TConfig> => {
	if (
		match.rulesVersion !== (game.rulesVersion ?? '1') ||
		!resolveRandomProvider(game, match.randomProviderId)
	)
		throw new Error('Incompatible game rules or random provider');
	const count = Math.max(0, Math.min(upToMoveCount, match.history.length));
	return applyRecords(
		game,
		initialMatch(game, match),
		match.history.slice(0, count),
	);
};

/**
 * Undo the most recent move in a match (when `turn.allowUndo: true` is configured on the game)
 * by deterministically replaying `history.slice(0, -1)` from the match's initial `seed`.
 */
export const undoMove = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	userId: string,
	now: number = Date.now(),
): ApplyMoveOutcome<TState, TConfig> => {
	if (!game.turn?.allowUndo) {
		return {
			ok: false,
			error: 'Undo is not enabled for this game',
			code: 'UNDO_DISABLED',
		};
	}
	const actor = checkActor(match, userId, { allowEliminated: true });
	if (!actor.ok) return actor;
	if (match.history.length === 0) {
		return { ok: false, error: 'No moves to undo', code: 'NOTHING_TO_UNDO' };
	}

	if (match.history.at(-1)?.playerId !== userId)
		return {
			ok: false,
			error: 'Only the last mover may undo',
			code: 'UNDO_FORBIDDEN',
		};
	const replayed = replayMatch(game, match, match.history.length - 1);
	const nextMatch: Match<TState, TConfig> = {
		...replayed,
		receipts: match.receipts,
		version: match.version + 1,
		updatedAt: now,
	};

	return {
		ok: true,
		match: nextMatch,
		notifications: [],
	};
};

/**
 * Forfeit / resign a match on behalf of `userId`.
 * If exactly 1 opponent remains, that opponent wins; otherwise the match finishes with `{ winner: null, reason }`.
 */
export const forfeitMatch = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	_game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	userId: string,
	now: number = Date.now(),
): ApplyMoveOutcome<TState, TConfig> => {
	const actor = checkActor(match, userId);
	if (!actor.ok) return actor;
	const eliminated = match.turn.eliminated ?? [];

	const remainingOpponents = match.players.filter(
		(p) => p.id !== userId && !eliminated.includes(p.id),
	);
	const reason = `${userId} forfeited`;
	const rankings =
		eliminated.length > 0
			? buildPlacementRankings(
					match.players.map((p) => p.id),
					[...eliminated, userId],
					remainingOpponents.length === 1 ? [remainingOpponents[0].id] : [],
				)
			: undefined;
	const result =
		remainingOpponents.length === 1
			? {
					winner: remainingOpponents[0].id,
					reason,
					...(rankings ? { rankings } : {}),
				}
			: {
					winner: null,
					reason,
					...(rankings ? { rankings } : {}),
				};

	const nextMatch: Match<TState, TConfig> = {
		...match,
		version: match.version + 1,
		status: 'finished',
		result,
		updatedAt: now,
		finishedAt: now,
	};

	const notifications: GameNotification[] =
		remainingOpponents.length > 0
			? [
					{
						id: generateId(),
						matchId: match.id,
						game: match.game,
						fromPlayerId: userId,
						toPlayerIds: remainingOpponents.map((p) => p.id),
						type: 'forfeit',
						message: `${userId} forfeited the match`,
						timestamp: now,
					},
				]
			: [];

	return {
		ok: true,
		match: nextMatch,
		notifications,
	};
};

function nextActivePlayerIndex(
	players: ReadonlyArray<PlayerRef>,
	currentIndex: number,
	eliminated: readonly string[],
): number {
	const count = players.length;
	if (count === 0) return 0;
	const eliminatedSet = new Set(eliminated);
	for (let step = 1; step <= count; step += 1) {
		const candidate = (currentIndex + step) % count;
		if (!eliminatedSet.has(players[candidate].id)) {
			return candidate;
		}
	}
	return (currentIndex + 1) % count;
}

/**
 * Compute final standings ordered from 1st to last place:
 * explicit `winners` first (preserving order), remaining surviving players next,
 * followed by eliminated players in reverse elimination order (most recently
 * eliminated finishes above earlier eliminations).
 */
export function buildPlacementRankings(
	players: readonly string[],
	eliminated: readonly string[] = [],
	winners: readonly string[] = [],
): string[] {
	const validPlayers = new Set(players);
	const eliminatedSet = new Set(eliminated);
	const ranked: string[] = [];
	const seen = new Set<string>();
	const push = (id: string) => {
		if (validPlayers.has(id) && !seen.has(id)) {
			seen.add(id);
			ranked.push(id);
		}
	};

	for (const winner of winners) {
		push(winner);
	}
	for (const id of players) {
		if (!eliminatedSet.has(id)) push(id);
	}
	for (let i = eliminated.length - 1; i >= 0; i -= 1) {
		push(eliminated[i]);
	}
	return ranked;
}
