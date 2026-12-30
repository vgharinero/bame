import type { ErrorInput } from './errors.js';
import {
	type InvalidMove,
	isInvalidMove,
	isTurnDirective,
	type TurnDirective,
} from './invalid.js';
import { allowsOutOfTurn } from './turn.js';
import type {
	EndIfContext,
	Game,
	GameResult,
	MatchView,
	MoveArgs,
	MoveCheck,
	MoveContext,
	MoveHandler,
	MoveMap,
	SetupContext,
	TurnOptions,
	ViewContext,
} from './types.js';

// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game shape
type AnyGame = Game<any, any, any, any>;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
type StateIn<G> = G extends Game<infer S, any, any, any> ? S : never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
type MovesIn<G> = G extends Game<any, infer M, any, any> ? M : never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
type ConfigIn<G> = G extends Game<any, any, infer C, any> ? C : never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
type ViewIn<G> = G extends Game<any, any, any, infer V> ? V : never;

/** What a move handler returned after a successful (non-invalid) execution. */
export type MoveOutcome<TState> = TState | TurnDirective | undefined;

/** Move handlers re-typed against an extended state, keeping their argument tuples. */
export type RebasedMoves<TMoves, TState, TConfig> = {
	[K in keyof TMoves]: MoveHandler<TState, MoveArgs<TMoves[K]>, TConfig>;
};

// biome-ignore lint/suspicious/noExplicitAny: preserve specific move parameter tuples
type AnyMoves = Record<string, (...args: any[]) => any>;

/**
 * Additions layered onto a finished `Game` from the outside: extra state,
 * moves, validation middleware, view transforms, end conditions and turn
 * options. Used by sandboxes, tutorials and puzzle modes.
 */
export interface GameExtension<
	TState,
	TMoves,
	TConfig,
	TView,
	TExtState,
	TExtView,
	TExtMoves extends AnyMoves,
> {
	/** Appended to the base game's name (`${base}-${name}`) so matches of both never mix. */
	name?: string;
	/**
	 * Overrides the base `rulesVersion`. Not needed for the extension itself:
	 * a different `name` already keeps extended matches apart from base matches.
	 */
	rulesVersion?: string;
	/** Runs after the base setup and returns the extended initial state. */
	setup?: (ctx: SetupContext<TConfig>, state: TState) => TExtState;
	/** Added or overriding moves; the function form receives the base moves to wrap. */
	moves?: TExtMoves | ((base: TMoves) => TExtMoves);
	/** Argument validation middleware; `next` runs the base validation (none for extension-only moves). */
	validateArgs?: (
		move: string,
		args: readonly unknown[],
		next: (move: string, args: readonly unknown[]) => ErrorInput | undefined,
	) => ErrorInput | undefined;
	/** View-level move check middleware; `next` runs the base check (`'unknown'` when absent). */
	checkMove?: (
		view: MatchView<TExtView>,
		move: string,
		args: readonly unknown[],
		next: (
			view: MatchView<TExtView>,
			move: string,
			args: readonly unknown[],
		) => MoveCheck,
	) => MoveCheck;
	/** Runs before every move (base and extension); returning `invalid(...)` rejects it. */
	beforeMove?: (
		ctx: MoveContext<TExtState, TConfig>,
		move: string,
		args: readonly unknown[],
		// biome-ignore lint/suspicious/noConfusingVoidType: optional rejection
	) => InvalidMove | void;
	/** Runs only after a valid move, with the state the move produced. */
	afterMove?: (
		ctx: MoveContext<TExtState, TConfig>,
		move: string,
		args: readonly unknown[],
		outcome: MoveOutcome<TExtState>,
	) => void;
	view?: {
		/** Transform the state before the base view sees it. */
		before?: (
			state: TExtState,
			ctx: ViewContext<TExtState, TConfig>,
		) => TExtState;
		/** Transform the base view (an object) into the extended view. */
		after?: (view: TView, ctx: ViewContext<TExtState, TConfig>) => TExtView;
	};
	/** End-condition middleware; `next` evaluates the base `endIf`. */
	endIf?: (
		ctx: EndIfContext<TExtState, TConfig>,
		next: (ctx?: EndIfContext<TExtState, TConfig>) => GameResult | undefined,
	) => GameResult | undefined;
	/**
	 * Merged with the base turn options: `freeMoves`, `raceMoves` and array
	 * `allowOutOfTurn` lists are unioned, a function `allowOutOfTurn` is OR-ed with the base
	 * policy; scalar options (and boolean `allowOutOfTurn`) override.
	 */
	turn?: TurnOptions<string>;
}

export type ExtendedGame<
	TGame extends AnyGame,
	TExtState,
	TExtView,
	TExtMoves,
> = Omit<TGame, keyof Game> &
	Game<
		TExtState,
		RebasedMoves<
			Omit<MovesIn<TGame>, keyof TExtMoves> & TExtMoves,
			TExtState,
			ConfigIn<TGame>
		>,
		ConfigIn<TGame>,
		TExtView
	>;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function unionList<T>(
	a: readonly T[] | undefined,
	b: readonly T[] | undefined,
): T[] | undefined {
	if (!a && !b) return undefined;
	return [...new Set([...(a ?? []), ...(b ?? [])])];
}

/** Merge extension turn options onto base options (see `GameExtension.turn`). */
export function mergeTurnOptions(
	base: TurnOptions<string> | undefined,
	ext: TurnOptions<string> | undefined,
): TurnOptions<string> | undefined {
	if (!ext) return base;
	const merged: TurnOptions<string> = { ...base, ...ext };
	const freeMoves = unionList(base?.freeMoves, ext.freeMoves);
	if (freeMoves) merged.freeMoves = freeMoves;
	const raceMoves = unionList(base?.raceMoves, ext.raceMoves);
	if (raceMoves) merged.raceMoves = raceMoves;
	const a = base?.allowOutOfTurn;
	const b = ext.allowOutOfTurn;
	if (typeof b === 'boolean') merged.allowOutOfTurn = b;
	else if (a === true) merged.allowOutOfTurn = true;
	else if (typeof a === 'function' || typeof b === 'function')
		merged.allowOutOfTurn = (move, ctx) =>
			allowsOutOfTurn(a, move, ctx) || allowsOutOfTurn(b, move, ctx);
	else merged.allowOutOfTurn = unionList(Array.isArray(a) ? a : undefined, b);
	if (merged.allowOutOfTurn === undefined) delete merged.allowOutOfTurn;
	return merged;
}

/**
 * Layer extra state, moves, checks, view transforms, end conditions and turn
 * options onto an existing game. The result is a normal `Game` (any extra
 * properties attached to the base game object are preserved).
 */
export function extendGame<
	TGame extends AnyGame,
	TExtState = StateIn<TGame>,
	TExtView = ViewIn<TGame>,
	TExtMoves extends AnyMoves = {},
>(
	game: TGame,
	extension: GameExtension<
		StateIn<TGame>,
		MovesIn<TGame>,
		ConfigIn<TGame>,
		ViewIn<TGame>,
		TExtState,
		TExtView,
		TExtMoves
	>,
): ExtendedGame<TGame, TExtState, TExtView, TExtMoves> {
	type S = TExtState;
	type C = ConfigIn<TGame>;
	const label = extension.name
		? `extendGame(${game.name}, ${extension.name})`
		: `extendGame(${game.name})`;
	const baseMoves = game.moves as MoveMap<S>;
	const extMoves = (
		typeof extension.moves === 'function'
			? extension.moves(game.moves as MovesIn<TGame>)
			: (extension.moves ?? {})
	) as MoveMap<S>;
	for (const [name, handler] of Object.entries(extMoves)) {
		if (typeof handler !== 'function')
			throw new Error(`${label}: move "${name}" must be a function`);
	}
	const isBaseMove = (move: string) => Object.hasOwn(baseMoves, move);

	const { beforeMove, afterMove } = extension;
	const combined: MoveMap<S> = { ...baseMoves, ...extMoves };
	const moves: MoveMap<S> = {};
	for (const [name, handler] of Object.entries(combined)) {
		moves[name] =
			beforeMove || afterMove
				? (ctx: MoveContext<S, C>, ...args: unknown[]) => {
						const rejected = beforeMove?.(ctx, name, args);
						if (isInvalidMove(rejected)) return rejected;
						const result = handler(ctx, ...args);
						if (isInvalidMove(result)) return result;
						if (afterMove) {
							if (result !== undefined && !isTurnDirective(result))
								ctx.state = result as S;
							afterMove(ctx, name, args, result as MoveOutcome<S>);
						}
						return result;
					}
				: handler;
	}

	const extSetup = extension.setup;
	const setup = extSetup
		? (ctx: SetupContext<C>) => {
				const state = game.setup(ctx);
				if (!isPlainObject(state))
					throw new Error(`${label}: base setup must return a JSON object`);
				return extSetup(ctx, state as StateIn<TGame>);
			}
		: game.setup;

	const baseValidate = (move: string, args: readonly unknown[]) =>
		isBaseMove(move) ? game.validateArgs?.(move, args) : undefined;
	const extValidate = extension.validateArgs;
	const validateArgs = extValidate
		? (move: string, args: readonly unknown[]) =>
				extValidate(move, args, baseValidate)
		: game.validateArgs
			? baseValidate
			: undefined;

	const baseCheck = (
		view: MatchView<TExtView>,
		move: string,
		args: readonly unknown[],
	): MoveCheck =>
		isBaseMove(move) && game.checkMove
			? game.checkMove(view as MatchView, move, args)
			: 'unknown';
	const extCheck = extension.checkMove;
	const checkMove = extCheck
		? (view: MatchView<TExtView>, move: string, args: readonly unknown[]) =>
				extCheck(view, move, args, baseCheck)
		: game.checkMove
			? baseCheck
			: undefined;

	const viewExt = extension.view;
	const view =
		viewExt?.before || viewExt?.after
			? (ctx: ViewContext<S, C>) => {
					const state = viewExt.before
						? viewExt.before(ctx.state, ctx)
						: ctx.state;
					const next = { ...ctx, state };
					const baseView = game.view ? game.view(next) : state;
					if (!viewExt.after) return baseView;
					if (!isPlainObject(baseView))
						throw new Error(
							`${label}: the base view must be a JSON object to extend it`,
						);
					return viewExt.after(baseView as ViewIn<TGame>, next);
				}
			: game.view;

	const baseEndIf = (ctx: EndIfContext<S, C>) => game.endIf?.(ctx);
	const extEndIf = extension.endIf;
	const endIf = extEndIf
		? (ctx: EndIfContext<S, C>) =>
				extEndIf(ctx, (override) => baseEndIf(override ?? ctx))
		: game.endIf;

	const turn = mergeTurnOptions(game.turn, extension.turn);

	const extended = {
		...(game as Record<string, unknown>),
		name: extension.name ? `${game.name}-${extension.name}` : game.name,
		moves,
		setup,
	};
	const optional = {
		rulesVersion: extension.rulesVersion ?? game.rulesVersion,
		validateArgs,
		checkMove,
		view,
		endIf,
		turn,
	};
	for (const [key, value] of Object.entries(optional)) {
		if (value === undefined) delete (extended as Record<string, unknown>)[key];
		else (extended as Record<string, unknown>)[key] = value;
	}
	return extended as unknown as ExtendedGame<
		TGame,
		TExtState,
		TExtView,
		TExtMoves
	>;
}
