import { assertJson, jsonClone, omitUndefined } from '../store/json.js';
import { BameError, type ErrorResult, errorResult } from './errors.js';
import {
	endTurn as createEndTurnDirective,
	invalid as createInvalidMove,
	keepTurn as createKeepTurnDirective,
	isInvalidMove,
	isTurnDirective,
} from './invalid.js';
import {
	defaultRandomProvider,
	type RandomProvider,
	resolveRandomProvider,
} from './random.js';
import { rulesPlayer, rulesView } from './seats.js';
import { isFreeMove, isRaceMove, isTurnAllowed } from './turn.js';
import {
	nextClock,
	nextTimeout,
	startClock,
	undoneClock,
} from './turn-timeout.js';
import type {
	FirstTurn,
	Game,
	GameNotification,
	GameNotificationInput,
	GameResult,
	Match,
	MatchCheckpoint,
	MatchView,
	MoveArgs,
	MoveContext,
	MoveMap,
	MoveRecord,
	PlayerRef,
	TurnOptions,
	TurnState,
	WaitForOptions,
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

export interface ActionOptions {
	/** The server is acting because the player ran out of time. */
	timedOut?: boolean;
}

const generateId = (): string => globalThis.crypto.randomUUID();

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

	const turn = openingTurn(
		players,
		game.firstTurn?.({
			state: structuredClone(initialState),
			players: structuredClone(players),
			config: structuredClone(config),
			random,
		}),
	);

	const match: Match<TState, TConfig> = {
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
	return {
		...match,
		...omitUndefined({
			...startClock(game, match),
			waitingSince: askedAt(turn.waitingFor, match.version),
		}),
	};
};

/** The turn a match opens with, from the game's `firstTurn` choice. */
function openingTurn(
	players: readonly PlayerRef[],
	first: FirstTurn | undefined,
): TurnState {
	const seatOf = (playerId: string) => {
		const index = players.findIndex((p) => p.id === playerId);
		if (index < 0)
			throw new Error(`firstTurn chose unknown player "${playerId}"`);
		return index;
	};
	const index = first?.playerId === undefined ? 0 : seatOf(first.playerId);
	const target = first?.waitFor;
	const waitingFor =
		target === 'all'
			? players.map((p) => p.id)
			: typeof target === 'string'
				? [target]
				: [...(target ?? [])];
	waitingFor.forEach(seatOf);
	return {
		number: 1,
		currentPlayerId: players[index].id,
		currentPlayerIndex: index,
		movesMade: 0,
		...(waitingFor.length > 0 ? { waitingFor } : {}),
	};
}

/** Every awaited player was asked at `version`. */
const askedAt = (
	waitingFor: readonly string[] | undefined,
	version: number,
): Record<string, number> | undefined =>
	waitingFor?.length
		? Object.fromEntries(waitingFor.map((id) => [id, version]))
		: undefined;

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
	playerId: string,
	{ allowEliminated = false } = {},
): ErrorResult | { ok: true; player: TPlayer } {
	if (match.status !== 'active')
		return {
			ok: false,
			error: 'Match is already finished',
			code: 'MATCH_FINISHED',
		};
	const player = match.players.find((p) => p.id === playerId);
	if (!player)
		return {
			ok: false,
			error: 'You are not a player in this match',
			code: 'NOT_A_PLAYER',
		};
	if (!allowEliminated && match.turn.eliminated?.includes(playerId))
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
	playerId: string,
	moveName: K,
	args: MoveArgs<TMoves[K]>,
	now: number = Date.now(),
	{ timedOut = false }: ActionOptions = {},
): ApplyMoveOutcome<TState, TConfig> => {
	const actor = checkActor(match, playerId);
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

	const turnOptions = game.turn as TurnOptions<string> | undefined;
	const isOutOfTurn = match.turn.currentPlayerId !== playerId;
	const isFree = isFreeMove(turnOptions, moveName);
	const isRace = isRaceMove(turnOptions, moveName);
	if (
		!isTurnAllowed(turnOptions, moveName, {
			state: match.state,
			playerId,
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

	const clonedArgs = structuredClone(args);
	return runStep(game, match, {
		player,
		run: (ctx) => handler(ctx, ...clonedArgs),
		record: {
			turn: match.turn.number,
			playerId,
			move: moveName,
			args: clonedArgs,
			timestamp: now,
			...(timedOut ? { timedOut } : {}),
		},
		provider,
		// Free moves and out-of-turn moves do not consume one of the turn owner's moves.
		countsAsTurnMove: !isOutOfTurn && !isFree,
		answersQuestion:
			(isRace || !isFree) && Boolean(match.turn.waitingFor?.includes(playerId)),
		isRace,
	});
};

interface Step<TState, TConfig> {
	player: PlayerRef;
	run: (ctx: MoveContext<TState, TConfig>) => unknown;
	record: MoveRecord;
	provider: RandomProvider;
	/** Consumes one of the turn owner's `movesPerTurn`. */
	countsAsTurnMove: boolean;
	/** The other awaited players are still deciding the same thing afterwards, unless re-asked. */
	answersQuestion: boolean;
	/** Leaves the open question as it is, also for its player, unless it calls `waitFor`. */
	isRace?: boolean;
}

/** Moves between checkpoints. An undo replays fewer, unless earlier undos went back past one. */
const MOVES_PER_CHECKPOINT = 100;

/**
 * The checkpoint after a move was made in `previous`. It is taken one move
 * late, so that the move which follows it can be undone from it too.
 */
const nextCheckpoint = <TState>(
	allowUndo: boolean | undefined,
	previous: Match<TState>,
): MatchCheckpoint<TState> | undefined => {
	const moves = previous.history.length;
	if (!allowUndo || moves === 0 || moves % MOVES_PER_CHECKPOINT !== 0)
		return previous.checkpoint;
	const { state, turn, rngState, updatedAt, deadline, banks, clock } = previous;
	return {
		moves,
		state,
		turn,
		rngState,
		updatedAt,
		...omitUndefined({ deadline, banks, clock }),
	};
};

/** Run a move or forfeit handler and build the next match from its effects. */
const runStep = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	step: Step<TState, TConfig>,
): ApplyMoveOutcome<TState, TConfig> => {
	const { player, record, provider, countsAsTurnMove } = step;
	const playerId = player.id;
	const now = record.timestamp;
	const leaving = record.kind === 'forfeit';
	const workingState = structuredClone(match.state);
	const random = provider.create(match.seed, match.rngState);

	const movesPerTurn = game.turn?.movesPerTurn ?? 1;
	const nextMovesMade = countsAsTurnMove
		? match.turn.movesMade + 1
		: match.turn.movesMade;

	// If an out-of-turn player makes an allowed out-of-turn move (e.g. accepting a trade
	// or a forced discard), keep the turn on the current turn owner by default.
	let shouldEndTurn = countsAsTurnMove ? nextMovesMade >= movesPerTurn : false;
	let endedExplicitly = false;
	let explicitNextPlayerId: string | undefined;
	const previousWaitingFor = match.turn.waitingFor ?? [];
	const stillAwaited = previousWaitingFor.filter(
		(id) => !leaving || id !== playerId,
	);
	let nextWaitingFor: string[] | undefined =
		stillAwaited.length > 0 ? stillAwaited : undefined;
	let asked = false;
	let newQuestion = false;
	const nextEliminated: string[] = [
		...(match.turn.eliminated ?? []),
		...(leaving ? [playerId] : []),
	];
	let invalidEliminatedPlayerId: string | undefined;
	const pendingNotifications: GameNotification[] = [];

	const ctx: MoveContext<TState, TConfig> = {
		state: workingState,
		player: rulesPlayer(player),
		players: match.players.map(rulesPlayer),
		turn: structuredClone(match.turn),
		config: structuredClone(match.config),
		random,
		...(record.timedOut ? { timedOut: true } : {}),
		endTurn: (nextPlayerId?: string) => {
			shouldEndTurn = true;
			endedExplicitly = true;
			explicitNextPlayerId = nextPlayerId;
			return createEndTurnDirective(nextPlayerId);
		},
		keepTurn: () => {
			shouldEndTurn = false;
			endedExplicitly = false;
			explicitNextPlayerId = undefined;
			return createKeepTurnDirective();
		},
		invalid: (reason) => createInvalidMove(reason),
		notify: <TData = unknown>(input: GameNotificationInput<TData>) => {
			let recipients: string[];
			if (input.to === 'all') {
				recipients = match.players.map((p) => p.id);
			} else if (input.to === 'opponents') {
				recipients = match.players
					.filter((p) => p.id !== playerId)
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
				fromPlayerId: playerId,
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
			options: WaitForOptions = {},
		) => {
			asked = true;
			newQuestion = options.newQuestion ?? false;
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
					.filter((p) => p.id !== playerId && !nextEliminated.includes(p.id))
					.map((p) => p.id);
			} else if (typeof target === 'string') {
				ids = [target];
			} else {
				ids = [...target];
			}
			const eligibleIds = ids.filter((id) => !nextEliminated.includes(id));
			nextWaitingFor = eligibleIds.length > 0 ? eligibleIds : undefined;
			// Waiting on players keeps the current turn open unless the move ends it itself
			if (nextWaitingFor && !endedExplicitly) {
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

	const returned = step.run(ctx);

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
		player: rulesPlayer(player),
		players: match.players.map(rulesPlayer),
		turn: {
			...structuredClone(match.turn),
			movesMade: nextMovesMade,
			...(nextEliminated.length > 0 ? { eliminated: [...nextEliminated] } : {}),
		},
		config: structuredClone(match.config),
	});
	const rawOutcome =
		rawEndResult &&
		'draw' in rawEndResult &&
		rawEndResult.draw === false &&
		!('winner' in rawEndResult)
			? undefined
			: rawEndResult;
	const unknownWinner = rawOutcome?.winners?.find(
		(id) => !match.players.some((p) => p.id === id),
	);
	if (unknownWinner !== undefined)
		return {
			ok: false,
			error: `Unknown winner "${unknownWinner}"`,
			code: 'UNKNOWN_PLAYER',
			params: { playerId: unknownWinner },
		};
	const remaining = match.players.filter((p) => !nextEliminated.includes(p.id));
	const endResult: GameResult | undefined =
		rawOutcome ??
		(remaining.length === 0
			? {
					winner: null,
					draw: true,
					reason: 'All players eliminated',
					rankings: buildPlacementRankings(
						match.players.map((p) => p.id),
						nextEliminated,
					),
				}
			: leaving && remaining.length === 1
				? forfeitResult(match, playerId, nextEliminated)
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
			// Only a question this step asked opens the next turn; older ones end with theirs.
			...(asked && nextWaitingFor ? { waitingFor: nextWaitingFor } : {}),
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
	const version = match.version + 1;
	const awaited = nextTurn.waitingFor ?? [];
	// The rest of the group is still on the same question only if this step was one of its
	// answers, in the same turn, and did not ask again (the actor, someone new, or everyone).
	const askedAgain =
		asked &&
		awaited.length > 0 &&
		(newQuestion ||
			nextTurn.number !== match.turn.number ||
			!step.answersQuestion ||
			awaited.includes(playerId) ||
			awaited.some((id) => !previousWaitingFor.includes(id)));
	const sameQuestion = step.answersQuestion && !askedAgain;
	const untouched = Boolean(step.isRace) && !asked;
	const nextMatch: Match<TState, TConfig> = {
		...match,
		version,
		status: endResult ? 'finished' : 'active',
		state: jsonClone(nextState),
		turn: nextTurn,
		result: endResult,
		rngState: random.getCursor(),
		history: [...match.history, record],
		// Nothing can be undone once the match has ended.
		checkpoint: endResult
			? undefined
			: nextCheckpoint(game.turn?.allowUndo, match),
		waitingSince:
			awaited.length > 0
				? Object.fromEntries(
						awaited.map((id) => [
							id,
							untouched || (sameQuestion && id !== playerId)
								? (match.waitingSince?.[id] ?? version)
								: version,
						]),
					)
				: undefined,
		updatedAt: now,
		finishedAt: endResult ? now : undefined,
	};

	return {
		ok: true,
		match: {
			...nextMatch,
			...nextClock(game, match, nextMatch, record, { askedAgain }),
		},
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
				players: match.players.map(rulesPlayer),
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
		...omitUndefined({
			deadline: match.deadline,
			banks: match.banks && { ...match.banks },
			// Lets `validateMove` run the rules on a client; a custom view may hide it.
			config:
				game.view || playerId === null
					? undefined
					: structuredClone(match.config),
		}),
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
	playerId: string,
	moveName: K,
	args: MoveArgs<TMoves[K]>,
): { ok: true } | ErrorResult => {
	if (matchOrView.turn.eliminated?.includes(playerId)) return ELIMINATED;
	if ('rngState' in matchOrView) {
		const outcome = applyMove(game, matchOrView, playerId, moveName, args);
		return outcome.ok ? { ok: true } : outcome;
	}

	if (game.checkMove) {
		if (
			!isTurnAllowed(game.turn as TurnOptions<string> | undefined, moveName, {
				state: matchOrView.state,
				playerId,
				turn: matchOrView.turn,
			})
		)
			return { ok: false, error: 'Not your turn', code: 'NOT_YOUR_TURN' };
		const res = game.checkMove(
			rulesView(matchOrView as unknown as MatchView<TView>),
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
		config: matchOrView.config as TConfig,
		rngState: 0,
		seed: 'dry-run-seed',
		history: [],
	};
	const outcome = applyMove(game, syntheticMatch, playerId, moveName, args);
	return outcome.ok ? { ok: true } : outcome;
};

/**
 * Returns `true` if `playerId` can legally execute `moveName` with `args` right now.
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
	playerId: string,
	moveName: K,
	...args: MoveArgs<TMoves[K]>
): boolean => validateMove(game, matchOrView, playerId, moveName, args).ok;

/**
 * The match right after setup, rebuilt from its id, players, config, seed,
 * random provider and `createdAt`. Seats stay with whoever controls them now.
 */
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
): Match<TState, TConfig> => ({
	...createMatch(game, {
		id: match.id,
		players: match.players.map((p) => p.id),
		config: match.config,
		seed: match.seed,
		randomProviderId: match.randomProviderId,
		now: match.createdAt,
	}),
	players: structuredClone(match.players),
});

/** Apply one recorded move or forfeit to `match`. */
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
	record.kind === 'forfeit'
		? forfeitMatch(game, match, record.playerId, record.timestamp, {
				timedOut: record.timedOut,
			})
		: applyMove(
				game,
				match,
				record.playerId,
				record.move as keyof TMoves & string,
				record.args as MoveArgs<TMoves[keyof TMoves & string]>,
				record.timestamp,
				{ timedOut: record.timedOut },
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
	assertReplayable(game, match);
	const count = Math.max(0, Math.min(upToMoveCount, match.history.length));
	return applyRecords(
		game,
		initialMatch(game, match),
		match.history.slice(0, count),
	);
};

function assertReplayable(
	// biome-ignore lint/suspicious/noExplicitAny: any game
	game: Game<any, any, any, any>,
	match: Pick<Match, 'rulesVersion' | 'randomProviderId'>,
): void {
	if (
		match.rulesVersion !== (game.rulesVersion ?? '1') ||
		!resolveRandomProvider(game, match.randomProviderId)
	)
		throw new Error('Incompatible game rules or random provider');
}

/** `match` before its last move, replayed from its checkpoint when that is early enough. */
const beforeLastMove = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
): Match<TState, TConfig> => {
	const count = match.history.length - 1;
	if (!match.checkpoint || match.checkpoint.moves > count)
		return replayMatch(game, match, count);
	assertReplayable(game, match);
	const { moves, ...past } = match.checkpoint;
	const start: Match<TState, TConfig> = {
		...match,
		deadline: undefined,
		banks: undefined,
		clock: undefined,
		waitingSince: undefined,
		...past,
		history: match.history.slice(0, moves),
	};
	return applyRecords(game, start, match.history.slice(moves, count));
};

/**
 * Undo the most recent move in a match (when `turn.allowUndo: true` is configured on the game)
 * by deterministically replaying the moves before it, from the match's `checkpoint` or its initial `seed`.
 */
export const undoMove = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	playerId: string,
	now: number = Date.now(),
): ApplyMoveOutcome<TState, TConfig> => {
	if (!game.turn?.allowUndo) {
		return {
			ok: false,
			error: 'Undo is not enabled for this game',
			code: 'UNDO_DISABLED',
		};
	}
	const actor = checkActor(match, playerId, { allowEliminated: true });
	if (!actor.ok) return actor;
	if (match.history.length === 0) {
		return { ok: false, error: 'No moves to undo', code: 'NOTHING_TO_UNDO' };
	}

	const last = match.history.at(-1);
	// Leaving, or running out of time, is final.
	if (last?.playerId !== playerId || last.kind || last.timedOut)
		return {
			ok: false,
			error: 'Only the last mover may undo',
			code: 'UNDO_FORBIDDEN',
		};
	const replayed = beforeLastMove(game, match);
	const version = match.version + 1;
	const nextMatch: Match<TState, TConfig> = {
		...replayed,
		...(match.lobbyId ? { lobbyId: match.lobbyId } : {}),
		receipts: match.receipts,
		version,
		waitingSince: askedAt(replayed.turn.waitingFor, version),
		updatedAt: now,
	};

	return {
		ok: true,
		match: { ...nextMatch, ...undoneClock(game, match, nextMatch, last) },
		notifications: [],
	};
};

/** The result when `leaverId` leaving ends the match: a single survivor wins, otherwise nobody does. */
function forfeitResult(
	match: Pick<Match, 'players'>,
	leaverId: string,
	eliminated: readonly string[],
): GameResult {
	const ids = match.players.map((p) => p.id);
	const survivors = ids.filter((id) => !eliminated.includes(id));
	const winners = survivors.length === 1 ? survivors : [];
	const details = {
		reason: `${leaverId} forfeited`,
		...(eliminated.length > 1
			? { rankings: buildPlacementRankings(ids, eliminated, winners) }
			: {}),
	};
	return winners.length === 1
		? { winner: winners[0], ...details }
		: { winner: null, ...details };
}

/**
 * Forfeit / resign a match on behalf of `playerId`.
 * When the game defines `onForfeit`, it runs, then `endIf` may give the result.
 * Failing that, a single remaining opponent wins and two or more play on.
 * Without `onForfeit`, two or more opponents finish with `{ winner: null, reason }`.
 */
export const forfeitMatch = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	playerId: string,
	now: number = Date.now(),
	{ timedOut = false }: ActionOptions = {},
): ApplyMoveOutcome<TState, TConfig> => {
	const actor = checkActor(match, playerId);
	if (!actor.ok) return actor;
	const eliminated = match.turn.eliminated ?? [];
	const record: MoveRecord = {
		turn: match.turn.number,
		playerId,
		move: 'forfeit',
		args: [],
		timestamp: now,
		kind: 'forfeit',
		...(timedOut ? { timedOut } : {}),
	};

	const remainingOpponents = match.players.filter(
		(p) => p.id !== playerId && !eliminated.includes(p.id),
	);
	const notifications: GameNotification[] =
		remainingOpponents.length > 0
			? [
					{
						id: generateId(),
						matchId: match.id,
						game: match.game,
						fromPlayerId: playerId,
						toPlayerIds: remainingOpponents.map((p) => p.id),
						type: 'forfeit',
						message: `${playerId} forfeited the match`,
						timestamp: now,
					},
				]
			: [];

	const { onForfeit } = game;
	const provider = resolveRandomProvider(game, match.randomProviderId);
	// A match recorded under other rules cannot be played on, so it ends below.
	const playable =
		provider && match.rulesVersion === (game.rulesVersion ?? '1');
	if (onForfeit && playable && remainingOpponents.length > 0) {
		const outcome = runStep(game, match, {
			player: actor.player,
			run: onForfeit,
			record,
			provider,
			countsAsTurnMove: false,
			answersQuestion: true,
		});
		return outcome.ok
			? {
					...outcome,
					notifications: [...notifications, ...outcome.notifications],
				}
			: outcome;
	}

	const nextMatch: Match<TState, TConfig> = {
		...match,
		version: match.version + 1,
		status: 'finished',
		result: forfeitResult(match, playerId, [...eliminated, playerId]),
		history: [...match.history, record],
		checkpoint: undefined,
		waitingSince: undefined,
		updatedAt: now,
		finishedAt: now,
	};

	return {
		ok: true,
		match: {
			...nextMatch,
			...nextClock(game, match, nextMatch, record),
		},
		notifications,
	};
};

/**
 * Act for the next player an overdue match is waiting on (see `turnTimeout`),
 * or return `undefined` when the game has nothing to do.
 */
export const applyTimeout = <
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = undefined,
	TView = TState,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	match: Match<TState, TConfig>,
	now: number = Date.now(),
): ApplyMoveOutcome<TState, TConfig> | undefined => {
	const timeout = nextTimeout(game, match);
	if (!timeout) return undefined;
	const { playerId, action } = timeout;
	return action === 'forfeit'
		? forfeitMatch(game, match, playerId, now, { timedOut: true })
		: applyMove(
				game,
				match,
				playerId,
				action.move,
				[...(action.args ?? [])] as MoveArgs<TMoves[keyof TMoves & string]>,
				now,
				{ timedOut: true },
			);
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
