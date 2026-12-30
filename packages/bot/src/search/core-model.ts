import {
	applyMove,
	awaitingPlayers,
	canonicalJson,
	defaultRandomProvider,
	type Game,
	type GameRandom,
	type GameResult,
	type Match,
	type MatchView,
	type MoveArgs,
	type MoveMap,
	omitUndefined,
	playerOutcome,
	viewFor,
} from '@bame/core';
import type { BotMove } from '../step.js';
import type { ForwardModel } from './model.js';

export interface TerminalValues {
	win?: number;
	draw?: number;
	loss?: number;
}

/**
 * Value of a finished match for `playerId`: `win` or `loss` when the result
 * names its winners, otherwise linear interpolation over `rankings`
 * (1st → `win`, last → `loss`), otherwise `draw`.
 */
export function resultValue(
	result: GameResult | undefined,
	playerId: string,
	values: TerminalValues = {},
): number {
	const { win = 1, draw = 0.5, loss = 0 } = values;
	if (!result) return draw;
	const outcome = playerOutcome(result, playerId);
	if (outcome !== 'draw') return outcome === 'win' ? win : loss;
	const rankings = result.rankings;
	if (rankings && rankings.length > 1) {
		const index = rankings.indexOf(playerId);
		if (index >= 0) return win + ((loss - win) * index) / (rankings.length - 1);
	}
	return draw;
}

export interface CoreModelOptions<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
> {
	game: Game<TState, TMoves, TConfig, TView>;
	/**
	 * Candidate moves for `playerId`. Over-generating is fine: moves the engine
	 * rejects are skipped, but every rejection costs a full `applyMove`.
	 */
	actions: (
		match: Match<TState, TConfig>,
		playerId: string,
	) => readonly BotMove[];
	/**
	 * Heuristic for active matches, ideally an estimated win chance in `[0, 1]`
	 * so it lines up with `terminal`. Receives the same projected view a human
	 * player would see, plus the full match for rules that need it.
	 */
	evaluate: (
		view: MatchView<TView>,
		playerId: string,
		match: Match<TState, TConfig>,
	) => number;
	/**
	 * Values for finished matches (default win `1`, draw `0.5`, loss `0`), or a
	 * function for score-based games that value the final state directly.
	 */
	terminal?:
		| TerminalValues
		| ((
				result: GameResult | undefined,
				playerId: string,
				match: Match<TState, TConfig>,
		  ) => number);
	/** Who acts next (default: first of `turn.waitingFor`, else `turn.currentPlayerId`). */
	actor?: (match: Match<TState, TConfig>) => string | null;
	/**
	 * Draw a fresh engine RNG cursor before every move (default `true`), so the
	 * search samples dice/draws instead of peeking at the match's real future
	 * random stream. Disable for fully deterministic games to save nothing but
	 * clarity — it is cheap either way.
	 */
	reseed?: boolean;
	/**
	 * Replace hidden information the observer cannot know (opponents' hands,
	 * deck order) with a plausible sample. Strongly recommended for games with
	 * a `view` projection; without it the search sees through hidden state.
	 */
	determinize?: (
		match: Match<TState, TConfig>,
		observerId: string,
		random: GameRandom,
	) => Match<TState, TConfig>;
	key?: (action: BotMove) => string;
}

export const defaultActor = (
	match: Pick<Match, 'status' | 'turn'>,
): string | null =>
	match.status === 'active' ? awaitingPlayers(match.turn)[0] : null;

/**
 * Wrap a `@bame/core` game as a `ForwardModel`. Transitions run through the
 * real `applyMove`, so search obeys exactly the same rules, turn order,
 * `waitFor` interrupts, eliminations and `endIf` as live matches.
 */
export function createCoreModel<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	options: CoreModelOptions<TState, TMoves, TConfig, TView>,
): ForwardModel<Match<TState, TConfig>, BotMove> {
	const { game, reseed = true, terminal } = options;
	const actorOf = options.actor ?? defaultActor;
	const empty: Match['history'] = [];
	// Results whose move consumed engine randomness (the RNG cursor advanced).
	const drewRandom = new WeakSet<object>();
	const terminalValue =
		typeof terminal === 'function'
			? terminal
			: (result: GameResult | undefined, playerId: string) =>
					resultValue(result, playerId, terminal);
	return {
		actor: (match) => actorOf(match),
		actions: (match) => {
			const actor = actorOf(match);
			return actor === null ? [] : options.actions(match, actor);
		},
		apply: (match, action, random) => {
			const actor = actorOf(match);
			if (actor === null) return null;
			const rngState = reseed ? random.int(0, 0xffffffff) : match.rngState;
			const outcome = applyMove(
				game,
				// Search never needs the move log; keeping it would make every ply O(history).
				{ ...match, history: empty, rngState },
				actor,
				action.move as keyof TMoves & string,
				(action.args ?? []) as MoveArgs<TMoves[keyof TMoves & string]>,
				match.updatedAt,
			);
			if (!outcome.ok) return null;
			if (reseed && outcome.match.rngState !== rngState)
				drewRandom.add(outcome.match);
			return outcome.match;
		},
		sampled: (match) => drewRandom.has(match),
		evaluate: (match, playerId) =>
			match.status === 'finished'
				? terminalValue(match.result, playerId, match)
				: options.evaluate(viewFor(game, match, playerId), playerId, match),
		...(options.determinize ? { determinize: options.determinize } : {}),
		key: options.key ?? canonicalJson,
	};
}

export interface MatchFromViewOptions<TState, TConfig> {
	/** Full state to search from — usually `view.state` plus sampled hidden info. */
	state: TState;
	config: TConfig;
	/** Seed for the rebuilt match's engine RNG (default `'bame-bot'`). */
	seed?: string;
}

/**
 * Rebuild a searchable `Match` from a projected `MatchView` (for client-side
 * bots that never see the authoritative match). Supply the full state; for
 * games without a `view` projection that is simply `view.state`.
 */
export function matchFromView<
	TState,
	TMoves extends MoveMap<TState>,
	TConfig,
	TView,
>(
	game: Game<TState, TMoves, TConfig, TView>,
	view: MatchView<TView>,
	options: MatchFromViewOptions<TState, TConfig>,
): Match<TState, TConfig> {
	const provider = game.randomProvider ?? defaultRandomProvider;
	const seed = options.seed ?? 'bame-bot';
	return {
		id: view.id,
		rulesVersion: game.rulesVersion ?? '1',
		randomProviderId: provider.id,
		game: view.game,
		version: view.version,
		status: view.status,
		players: structuredClone(view.players),
		config: structuredClone(options.config),
		state: structuredClone(options.state),
		turn: structuredClone(view.turn),
		...(view.result ? { result: structuredClone(view.result) } : {}),
		rngState: provider.create(seed).getCursor(),
		seed,
		history: [],
		createdAt: view.createdAt,
		updatedAt: view.updatedAt,
		...omitUndefined({ finishedAt: view.finishedAt }),
	};
}
