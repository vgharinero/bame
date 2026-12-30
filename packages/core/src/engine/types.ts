import type { ErrorInput } from './errors.js';
import type { InvalidMove, TurnDirective } from './invalid.js';
import type { GameRandom, RandomProvider } from './random.js';

export type PlayerConfig = number | { min: number; max: number };

export interface PlayerRef {
	/** The seat's permanent identity: the only one that rules, turns and results use. */
	id: string;
	index: number;
	/**
	 * The user who controls the seat, set only while that is not user `id`
	 * (see `matches.assignSeat`). Game rules never receive it.
	 */
	userId?: string;
}

/** How a match ended. Use `playerOutcome` to ask how it went for one player. */
export type GameResult =
	| {
			winner: string;
			winners?: undefined;
			scores?: Record<string, number>;
			rankings?: string[];
			reason?: string;
	  }
	| {
			winner: null;
			winners?: undefined;
			draw?: boolean;
			scores?: Record<string, number>;
			rankings?: string[];
			reason?: string;
	  }
	| {
			draw: boolean;
			winner?: null;
			winners?: undefined;
			scores?: Record<string, number>;
			rankings?: string[];
			reason?: string;
	  }
	| {
			/**
			 * Everyone listed won and everyone else lost (teams, co-op, shared
			 * victories). An empty list means everybody lost.
			 */
			winners: string[];
			winner?: undefined;
			draw?: undefined;
			scores?: Record<string, number>;
			rankings?: string[];
			reason?: string;
	  };

export interface GameNotificationInput<TData = unknown> {
	/**
	 * Recipient player ID, array of player IDs, `'all'` (every player in the match),
	 * or `'opponents'` (every player except the player making the move).
	 */
	to: string | readonly string[] | 'all' | 'opponents';
	/** Notification category (e.g. `'offer'`, `'response_required'`, `'turn_reminder'`) */
	type: string;
	/** Human-readable notification text */
	message: string;
	/** Optional structured payload (e.g. trade offer details) */
	data?: TData;
}

export interface GameNotification<TData = unknown> {
	id: string;
	matchId: string;
	game: string;
	fromPlayerId: string;
	toPlayerIds: string[];
	/**
	 * The users to reach, set only when someone else controls a recipient's
	 * seat; otherwise they are `toPlayerIds`.
	 */
	toUserIds?: string[];
	type: string;
	message: string;
	data?: TData;
	timestamp: number;
}

export interface SetupContext<TConfig = unknown> {
	players: PlayerRef[];
	config: TConfig;
	random: GameRandom;
}

export interface WaitForOptions {
	/** Reject answers sent before this move, and restart the question's time limit. */
	newQuestion?: boolean;
}

/** Who opens the match (see `GameSpec.firstTurn`). */
export interface FirstTurn {
	/** Player who takes the first turn (default: the first seat). */
	playerId?: string;
	/** Open the match waiting on these players, e.g. `'all'` for a simultaneous first choice. */
	waitFor?: string | readonly string[] | 'all';
}

export interface FirstTurnContext<TState, TConfig = unknown>
	extends SetupContext<TConfig> {
	/** The state `setup` returned. */
	state: TState;
}

export interface TurnTimeoutContext<TState, TConfig = unknown> {
	state: TState;
	players: PlayerRef[];
	turn: TurnState;
	config: TConfig;
}

/** What happens to a player who ran out of time: a move played for them, or a forfeit. */
export type TimeoutAction<TMoveNames extends string = string> =
	| { move: TMoveNames; args?: readonly unknown[] }
	| 'forfeit';

export interface TurnTimeout<
	TState,
	TMoveNames extends string = string,
	TConfig = unknown,
> {
	/**
	 * Time allowed for each turn and for each `waitFor` question, in
	 * milliseconds. Return `undefined` for no limit (e.g. from a lobby setting).
	 * A question pauses the turn, which then goes on with the time it had left.
	 */
	ms?:
		| number
		| ((ctx: TurnTimeoutContext<TState, TConfig>) => number | undefined);
	/** Thinking time for the whole match (a chess clock), alone or next to `ms`. */
	bank?: TimeBank<TState, TConfig>;
	/**
	 * Chosen by the server for each player who ran out of time: everyone still
	 * awaited when the turn or question limit passes, or only the player whose
	 * bank is empty. The move goes through the normal rules and history.
	 */
	action: (
		ctx: TurnTimeoutContext<TState, TConfig> & {
			player: PlayerRef;
			/** What ran out: the turn or question limit (`ms`), or the player's bank. */
			clock: 'turn' | 'bank';
		},
	) => TimeoutAction<TMoveNames>;
}

/**
 * A budget per player that only runs while the match waits on them. A player
 * whose bank ran out and who did not forfeit goes on with `incrementMs`, or
 * ten seconds if that is more.
 */
export interface TimeBank<TState, TConfig = unknown> {
	/**
	 * Each player's budget in milliseconds, read once when the match starts.
	 * Return `undefined` for no bank (e.g. from a lobby setting).
	 */
	ms:
		| number
		| ((ctx: TurnTimeoutContext<TState, TConfig>) => number | undefined);
	/**
	 * Added when a turn ends, once per turn, to every player who acted in it
	 * while the match was waiting on them.
	 */
	incrementMs?: number;
}

/** Adjusts the match after a player left it (see `GameSpec.onForfeit`). */
export type ForfeitHandler<TState, TConfig = unknown> = (
	ctx: MoveContext<TState, TConfig>,
	// biome-ignore lint/suspicious/noConfusingVoidType: allow handlers with no return statement
) => TState | TurnDirective | undefined | void;

export interface MoveContext<TState, TConfig = unknown> {
	state: TState;
	player: PlayerRef;
	players: PlayerRef[];
	turn: TurnState;
	config: TConfig;
	random: GameRandom;
	/** Set when the engine plays this move for a player who ran out of time (`turnTimeout`). */
	timedOut?: boolean;
	/**
	 * Explicitly end the current player's turn and optionally jump to a specific
	 * `nextPlayerId` (e.g. for snake drafts, reversed or skipped turns, or custom turn order).
	 * A `waitFor` in the same move, before or after, opens the new turn with that question;
	 * one left open by an earlier move is dropped.
	 */
	endTurn(nextPlayerId?: string): TurnDirective;
	/**
	 * Keep the turn on the current player after this move finishes.
	 * If a move both keeps and ends the turn, the last one wins.
	 */
	keepTurn(): TurnDirective;
	/**
	 * Reject the move with a human-readable error message without modifying state.
	 */
	invalid(reason: ErrorInput): InvalidMove;
	/**
	 * Emit a notification to specific players, `'opponents'`, or `'all'`
	 * (e.g. when proposing a market trade offer or requiring players to discard on a 7).
	 */
	notify<TData = unknown>(notification: GameNotificationInput<TData>): void;
	/**
	 * Pause the current turn to wait for specific player(s) to respond out-of-turn
	 * (e.g. waiting for several players to discard, or for an opponent to answer
	 * a reaction card).
	 * Pass `null` or `[]` once all responses are complete to resume normal turn flow.
	 * The turn stays where it is unless the move also calls `endTurn`.
	 *
	 * Players who are still being asked the same question may answer at the same
	 * moment without conflicting. Calling `waitFor` with only the remaining
	 * players keeps the question open; pass `{ newQuestion: true }` when the
	 * answer just given changes what the others are deciding, so answers sent
	 * before they saw it are rejected.
	 */
	waitFor(
		playerIds: string | readonly string[] | 'opponents' | 'all' | null,
		options?: WaitForOptions,
	): void;
	/**
	 * Mark a player as eliminated from the match (e.g. conquered or
	 * bankrupt). Eliminated players are skipped in default turn
	 * rotation, rejected from submitting moves (`PLAYER_ELIMINATED`), and keep
	 * read access via `view(...)`.
	 */
	eliminate(playerId: string): void;
}

export interface EndIfContext<TState, TConfig = unknown> {
	state: TState;
	player: PlayerRef;
	players: PlayerRef[];
	turn: TurnState;
	config: TConfig;
}

export interface ViewContext<TState, TConfig = unknown> {
	state: TState;
	/** Whose view this is; `null` for a spectator, who should see no secrets. */
	playerId: string | null;
	players: PlayerRef[];
	turn: TurnState;
	config: TConfig;
}

// biome-ignore lint/suspicious/noExplicitAny: variadic move args inference
export type MoveHandler<TState, TArgs extends any[] = any[], TConfig = any> = (
	ctx: MoveContext<TState, TConfig>,
	...args: TArgs
	// biome-ignore lint/suspicious/noConfusingVoidType: allow move functions with no return statement
) => TState | InvalidMove | TurnDirective | undefined | void;

export type MoveMap<TState> = Record<string, MoveHandler<TState>>;

export type MoveArgs<THandler> = THandler extends (
	// biome-ignore lint/suspicious/noExplicitAny: context first arg
	ctx: any,
	...args: infer TArgs
) => unknown
	? TArgs
	: unknown[];

/** What a function `allowOutOfTurn` policy sees. */
export interface OutOfTurnContext {
	/** The match state (a view's state when checked on a client). */
	state: unknown;
	playerId: string;
	turn: TurnState;
}

export interface TurnOptions<TMoveNames extends string = string> {
	/**
	 * Maximum moves a player can make in a single turn before the turn
	 * automatically advances to the next player. Defaults to 1.
	 */
	movesPerTurn?: number;
	/**
	 * Allow non-active players (`player.id !== turn.currentPlayerId`) to execute moves:
	 * - `true`: Any player in the match can execute any move at any time (simultaneous-action games such as drafting or sealed orders).
	 * - `TMoveNames[]`: Specific move names that non-active players can call during another player's turn (e.g. `['acceptTrade', 'declineTrade', 'discardCards']`).
	 * - a function: decided per call from the state (e.g. a sandbox option that lets controlled seats act out of turn).
	 */
	allowOutOfTurn?:
		| boolean
		| readonly TMoveNames[]
		| ((move: string, ctx: OutOfTurnContext) => boolean);
	/**
	 * Whether players can undo the last move via `bame.matches.undo()` / `useMatch().undo()`.
	 * Defaults to `false`.
	 */
	allowUndo?: boolean;
	/**
	 * Moves that do not count as a turn action (e.g. editor or sandbox commands):
	 * they may be called out of turn, never increment `turn.movesMade`, and never
	 * end the turn automatically. An explicit `endTurn()` directive is still honored.
	 */
	freeMoves?: readonly TMoveNames[];
	/**
	 * Free moves that players race to make (grabbing a totem, buzzing in, bidding):
	 * besides what `freeMoves` allows, they never conflict. Each one is decided by
	 * its own rules against the state at that moment, even if its player had not
	 * seen the latest changes, so the first to arrive wins. When it matters, pass
	 * what the player was reacting to as an argument (e.g. the card's ID) and
	 * reject the move if that is no longer there.
	 */
	raceMoves?: readonly TMoveNames[];
}

export type MoveCheck = 'allowed' | 'denied' | 'unknown';
export interface ActionReceipt {
	actor: string;
	requestId: string;
	expectedVersion: number;
	appliedVersion: number;
	digest: string;
}

export interface GameSpec<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig = unknown,
	TView = TState,
> {
	name: string;
	rulesVersion?: string;
	randomProvider?: RandomProvider;
	validateConfig?: (config: TConfig) => ErrorInput | undefined;
	/** Optional dynamic player bounds derived from validated lobby/match config. */
	playerBounds?: (config: TConfig) => PlayerConfig | undefined;
	validateArgs?(
		move: keyof TMoves & string,
		args: readonly unknown[],
	): ErrorInput | undefined;
	checkMove?(
		view: MatchView<TView>,
		move: keyof TMoves & string,
		args: readonly unknown[],
	): MoveCheck;
	players: PlayerConfig;
	setup: (ctx: SetupContext<TConfig>) => TState;
	moves: TMoves;
	endIf?: (ctx: EndIfContext<TState, TConfig>) => GameResult | undefined;
	/** What each player may see of the state. Without it, everyone receives all of it. */
	view?: (ctx: ViewContext<TState, TConfig>) => TView;
	/**
	 * Says that the state holds no secrets, so the game needs no `view`.
	 * Without either, `createBameHandler` warns outside production.
	 */
	publicState?: boolean;
	turn?: TurnOptions<keyof TMoves & string>;
	/** Choose who starts, right after `setup` (default: the first seat, i.e. the host). */
	firstTurn?: (ctx: FirstTurnContext<TState, TConfig>) => FirstTurn | undefined;
	/**
	 * Runs when a player forfeits and at least one other remains, followed by
	 * `endIf`. The leaver is already eliminated and no longer awaited; use this
	 * to return their cards, resolve what they were blocking, or end the turn.
	 * If `endIf` gives no result, a single remaining player wins and two or more
	 * play on. Without it, a forfeit always finishes the match, with no winner
	 * when several players remain.
	 */
	onForfeit?: ForfeitHandler<TState, TConfig>;
	/** Server-enforced time limit for turns and `waitFor` answers. */
	turnTimeout?: TurnTimeout<TState, keyof TMoves & string, TConfig>;
}

export interface NormalizedPlayerBounds {
	minPlayers: number;
	maxPlayers: number;
}

export type Game<
	TState = unknown,
	TMoves extends MoveMap<TState> = MoveMap<TState>,
	TConfig = unknown,
	TView = TState,
> = GameSpec<TState, TMoves, TConfig, TView> & NormalizedPlayerBounds;

// biome-ignore lint/suspicious/noExplicitAny: type extractor
export type StateOf<TGame> = TGame extends Game<infer S, any, any, any>
	? S
	: never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
export type MovesOf<TGame> = TGame extends Game<any, infer M, any, any>
	? M
	: never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
export type ConfigOf<TGame> = TGame extends Game<any, any, infer C, any>
	? C
	: never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
export type ViewOf<TGame> = TGame extends Game<any, any, any, infer V>
	? V
	: never;

export type MatchStatus = 'active' | 'finished';

export interface TurnState {
	/** 1-based turn counter */
	number: number;
	/** ID of the player whose turn it is */
	currentPlayerId: string;
	/** 0-based index in `players` */
	currentPlayerIndex: number;
	/** Number of moves already made during the current turn */
	movesMade: number;
	/**
	 * Optional list of player IDs the match is currently waiting on to act
	 * (set via `ctx.waitFor(...)` during interrupts, forced discards, or trade offers).
	 * When omitted, the match is waiting on `[currentPlayerId]`.
	 */
	waitingFor?: string[];
	/**
	 * Ordered list of eliminated player IDs (in elimination order, oldest first).
	 * Set via `ctx.eliminate(playerId)`. Omitted when no players are eliminated.
	 */
	eliminated?: string[];
}

export interface MoveRecord {
	turn: number;
	playerId: string;
	move: string;
	args: unknown[];
	timestamp: number;
	/** Set when the player left the match instead of making a move. */
	kind?: 'forfeit';
	/** Set when the server acted because the player ran out of time. */
	timedOut?: true;
}

/** Where the turn or question limit (`turnTimeout.ms`) stands. */
export interface ClockLimits {
	/** When the current turn or question limit runs out. */
	limitAt?: number;
	/** The turn's own limit while a question holds it up. */
	paused?: {
		/** When the question was asked. */
		since: number;
		/** Time the turn had left (absent when the turn opened with the question). */
		leftMs?: number;
	};
}

/** Wall-clock bookkeeping of a `turnTimeout`. */
export interface MatchClock extends ClockLimits {
	/** Who has earned an increment when the turn ends. */
	acted?: string[];
	/** The limits before the last move, in case it is undone. */
	before?: ClockLimits;
}

/** A match as it was after its first `moves` moves. */
export interface MatchCheckpoint<TState = unknown>
	extends Pick<
		Match<TState>,
		'state' | 'turn' | 'rngState' | 'updatedAt' | 'deadline' | 'banks' | 'clock'
	> {
	moves: number;
}

export interface Match<TState = unknown, TConfig = unknown> {
	id: string;
	/** Room that created this match, retained across rematches. */
	lobbyId?: string;
	rulesVersion: string;
	randomProviderId: string;
	receipts?: ActionReceipt[];
	game: string;
	version: number;
	status: MatchStatus;
	players: PlayerRef[];
	config: TConfig;
	state: TState;
	turn: TurnState;
	result?: GameResult;
	/** Internal RNG state cursor (never exposed in MatchView) */
	rngState: number;
	/** Internal initial seed (never exposed in MatchView) */
	seed: string;
	history: MoveRecord[];
	/** Internal: where `undoMove` starts replaying a long match, if the game allows undo. */
	checkpoint?: MatchCheckpoint<TState>;
	/** When the awaited players run out of time (epoch ms), if the game sets a `turnTimeout`. */
	deadline?: number;
	/** Thinking time each player has left (ms) as of `updatedAt`; see `bankLeft`. */
	banks?: Record<string, number>;
	/** Internal: what `deadline` is worked out from, besides `banks`. */
	clock?: MatchClock;
	/**
	 * Internal: for each player in `turn.waitingFor`, the match version since
	 * which they have been asked the same question.
	 */
	waitingSince?: Record<string, number>;
	createdAt: number;
	updatedAt: number;
	finishedAt?: number;
}

export interface MatchView<TView = unknown> {
	id: string;
	game: string;
	version: number;
	status: MatchStatus;
	players: PlayerRef[];
	playerId: string | null;
	state: TView;
	/**
	 * The match config, so clients can check moves with the real rules. Only in
	 * players' views of games without a `view`; a game with one puts what its
	 * players may know of the config in the state it returns.
	 */
	config?: unknown;
	turn: TurnState;
	result?: GameResult;
	/** When the awaited players run out of time (epoch ms), if the game sets a `turnTimeout`. */
	deadline?: number;
	/**
	 * Thinking time each player has left (ms) as of `updatedAt`, if the game
	 * sets a `turnTimeout.bank`. It runs for the players the match is waiting
	 * on; `bankLeft(view, playerId)` gives the time left right now.
	 */
	banks?: Record<string, number>;
	createdAt: number;
	updatedAt: number;
	finishedAt?: number;
}
