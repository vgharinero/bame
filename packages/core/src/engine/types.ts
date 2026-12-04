import type { ErrorInput } from './errors.js';
import type { InvalidMove, TurnDirective } from './invalid.js';
import type { GameRandom, RandomProvider } from './random.js';

export type PlayerConfig = number | { min: number; max: number };

export interface PlayerRef {
	id: string;
	index: number;
}

export type GameResult =
	| {
			winner: string;
			scores?: Record<string, number>;
			rankings?: string[];
			reason?: string;
	  }
	| {
			winner: null;
			draw?: boolean;
			scores?: Record<string, number>;
			rankings?: string[];
			reason?: string;
	  }
	| {
			draw: boolean;
			winner?: null;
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

export interface MoveContext<TState, TConfig = unknown> {
	state: TState;
	player: PlayerRef;
	players: PlayerRef[];
	turn: TurnState;
	config: TConfig;
	random: GameRandom;
	/**
	 * Explicitly end the current player's turn and optionally jump to a specific
	 * `nextPlayerId` (e.g. for snake drafts, reversed or skipped turns, or custom turn order).
	 */
	endTurn(nextPlayerId?: string): TurnDirective;
	/**
	 * Keep the turn on the current player after this move finishes.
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
	 */
	waitFor(
		playerIds: string | readonly string[] | 'opponents' | 'all' | null,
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
	view?: (ctx: ViewContext<TState, TConfig>) => TView;
	turn?: TurnOptions<keyof TMoves & string>;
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
	turn: TurnState;
	result?: GameResult;
	createdAt: number;
	updatedAt: number;
	finishedAt?: number;
}
