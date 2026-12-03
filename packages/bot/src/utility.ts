import { canonicalJson, compareStrings, omitUndefined } from '@bame/core';
import type {
	ActionDefinition,
	ActionPriority,
	ActionUtility,
} from '@bame/core/patterns';
import {
	type AnyBotContext,
	type BotContext,
	type BotDifficultyTable,
	DEFAULT_BOT_DIFFICULTIES,
	isBotDifficulty,
	traitBias,
} from './personality.js';

/** Candidate tier (core `ActionPriority`): `required` > `optional` > `fallback`. */
export type BotPriority = ActionPriority;

export const BOT_PRIORITY_RANK: Readonly<Record<BotPriority, number>> = {
	required: 2,
	optional: 1,
	fallback: 0,
};

/** Metadata the step runner uses to budget and retry a candidate. */
export interface BotCandidateMeta {
	/** Shared budget key for `maxUsesPerTurn` (defaults to the action key). */
	usageKey?: string;
	/** Successful uses per bot turn in one runtime; a reload starts a new budget. */
	maxUsesPerTurn?: number;
	/**
	 * Rejection codes caused by information the bot could not see (hidden hands,
	 * secret objectives). Such rejections fall through to the next candidate.
	 */
	retryOn?: readonly string[];
}

/** One scored option before ranking. */
export interface BotCandidate<TAction, TTrait extends string = string>
	extends BotCandidateMeta {
	action: TAction;
	/** Score, or a thunk evaluated only once the action passes `isAllowed`. */
	utility: number | (() => number);
	priority?: BotPriority;
	/** Personality traits this action expresses (e.g. `['aggression']`). */
	tags?: readonly TTrait[];
}

export interface RankedCandidate<TAction> extends BotCandidateMeta {
	action: TAction;
	/** Canonical key used for de-duplication and deterministic tie-breaking. */
	key: string;
	priority: BotPriority;
	/** Final score after trait bias and jitter. */
	utility: number;
	/** Raw score returned by the heuristic. */
	baseUtility: number;
}

export interface RankOptions<TAction, TTrait extends string = string> {
	/** Personality (trait bias), difficulty (jitter scale) and PRNG (jitter + ties). */
	bot?: AnyBotContext<TTrait>;
	/** Legality filter (e.g. `game.checkMove(view, ...) !== 'denied'`). */
	isAllowed?: (action: TAction) => boolean;
	/**
	 * The game's difficulty ladder (default `DEFAULT_BOT_DIFFICULTIES`); its
	 * `jitter` applies only when `bot.random` exists. Unknown levels get none.
	 */
	difficulties?: BotDifficultyTable;
	/** Maximum absolute trait bias (default `3.5`). */
	traitScale?: number;
	/**
	 * High-confidence scores (e.g. an immediate win) bypass bias and jitter so
	 * personalities and easy difficulty never throw a won game.
	 */
	isConfident?: (utility: number) => boolean;
	/** Drop `optional` candidates with negative base utility (default `true`). */
	pruneNegative?: boolean;
	/** Canonical key (default `canonicalJson` from `@bame/core`). */
	keyOf?: (action: TAction) => string;
}

function jitterScale(options: RankOptions<unknown, string>): number {
	const { bot, difficulties = DEFAULT_BOT_DIFFICULTIES } = options;
	if (!bot?.random || !isBotDifficulty(difficulties, bot.difficulty)) return 0;
	return difficulties[bot.difficulty].jitter;
}

/**
 * Score, filter, de-duplicate and sort candidates:
 * priority tier → utility (with trait bias + difficulty jitter for optional
 * moves) → seeded tie-break → canonical key. Output is fully deterministic for a
 * given candidate order and seed.
 */
export function rankCandidates<TAction, TTrait extends string = string>(
	candidates: Iterable<BotCandidate<TAction, TTrait>>,
	options: RankOptions<TAction, TTrait> = {},
): RankedCandidate<TAction>[] {
	const {
		bot,
		isAllowed,
		traitScale = 3.5,
		isConfident,
		pruneNegative = true,
		keyOf = canonicalJson,
	} = options;
	const scale = jitterScale(options as RankOptions<unknown, string>);
	const scored: (RankedCandidate<TAction> & { tieBreak: number })[] = [];
	for (const candidate of candidates) {
		if (isAllowed && !isAllowed(candidate.action)) continue;
		const priority = candidate.priority ?? 'optional';
		const base =
			typeof candidate.utility === 'function'
				? candidate.utility()
				: candidate.utility;
		if (!Number.isFinite(base))
			throw new Error(
				`Non-finite bot utility for ${keyOf(candidate.action)}: ${base}`,
			);
		if (priority === 'optional' && pruneNegative && base < 0) continue;
		let utility = base;
		if (priority === 'optional' && !isConfident?.(base)) {
			if (bot)
				utility += traitBias(bot.personality, candidate.tags, traitScale);
			if (scale > 0 && bot?.random)
				utility += (bot.random.next() * 2 - 1) * scale;
		}
		const key = keyOf(candidate.action);
		scored.push({
			action: candidate.action,
			key,
			priority,
			utility,
			baseUtility: base,
			tieBreak: bot?.random ? bot.random.next() : 0,
			...omitUndefined({
				usageKey: candidate.usageKey,
				maxUsesPerTurn: candidate.maxUsesPerTurn,
				retryOn: candidate.retryOn,
			}),
		});
	}
	scored.sort(
		(a, b) =>
			BOT_PRIORITY_RANK[b.priority] - BOT_PRIORITY_RANK[a.priority] ||
			b.utility - a.utility ||
			a.tieBreak - b.tieBreak ||
			compareStrings(a.key, b.key),
	);
	const seen = new Set<string>();
	const ranked: RankedCandidate<TAction>[] = [];
	for (const { tieBreak: _tieBreak, ...entry } of scored) {
		if (seen.has(entry.key)) continue;
		seen.add(entry.key);
		ranked.push(entry);
	}
	return ranked;
}

/** A heuristic bound to the engine action each of its candidates produces. */
export interface UtilitySource<
	TView,
	TAction,
	TTrait extends string = string,
	TBot extends AnyBotContext<TTrait> = BotContext<TTrait>,
> {
	collect(view: TView, bot: TBot): Iterable<BotCandidate<TAction, TTrait>>;
}

/**
 * Bind a core `ActionUtility` heuristic to the action it produces, e.g.
 * `utilitySource(structure.ai, (vertex) => ({ move: 'build', args: ['city', vertex] }))`.
 * Utilities stay lazy until the action passes `isAllowed`.
 */
export function utilitySource<
	TView,
	TCandidate,
	TAction,
	TTrait extends string = string,
	TBot extends AnyBotContext<TTrait> = BotContext<TTrait>,
>(
	ai: ActionUtility<TCandidate, TView, TBot, TTrait>,
	toAction: (candidate: TCandidate) => TAction,
	meta: Omit<BotCandidateMeta, 'maxUsesPerTurn'> & {
		priority?: BotPriority;
	} = {},
): UtilitySource<TView, TAction, TTrait, TBot> {
	const { priority = ai.priority ?? 'optional', ...rest } = meta;
	return {
		*collect(view, bot) {
			for (const candidate of ai.candidates(view, bot))
				yield {
					action: toAction(candidate),
					utility: () => ai.utility(view, candidate, bot),
					priority,
					...(ai.tags ? { tags: ai.tags } : {}),
					...omitUndefined({ maxUsesPerTurn: ai.maxUsesPerTurn }),
					...rest,
				};
		},
	};
}

/**
 * Source for a `@bame/core/patterns` action definition: its `ai` heuristic,
 * `hiddenRejections` as `retryOn`, and `permission: 'waiting'` (a response the
 * match is blocked on) promoted to `required`. Definitions without `ai` yield
 * nothing. `usageKey` defaults to the definition id.
 */
export function actionSource<
	TView,
	TAction,
	TTrait extends string = string,
	TBot extends AnyBotContext<TTrait> = BotContext<TTrait>,
>(
	definition: Pick<
		ActionDefinition<{ view: TView; bot: TBot; tag: TTrait }>,
		'id' | 'ai' | 'hiddenRejections' | 'permission'
	>,
	toAction: (payload: unknown) => TAction,
	meta: { usageKey?: string } = {},
): UtilitySource<TView, TAction, TTrait, TBot> {
	const { ai } = definition;
	if (!ai) return { collect: () => [] };
	return utilitySource(ai, toAction, {
		usageKey: meta.usageKey ?? definition.id,
		...(ai.priority === 'required' || definition.permission === 'waiting'
			? { priority: 'required' as const }
			: {}),
		...(definition.hiddenRejections
			? { retryOn: definition.hiddenRejections }
			: {}),
	});
}

export type BotActionSource<
	TView,
	TAction,
	TTrait extends string = string,
	TBot extends AnyBotContext<TTrait> = BotContext<TTrait>,
> =
	| UtilitySource<TView, TAction, TTrait, TBot>
	| ((view: TView, bot: TBot) => Iterable<BotCandidate<TAction, TTrait>>);

/**
 * Collect candidates from every source and yield them best-first.
 * Pair with `runBotStep`, which walks this order until one move succeeds.
 */
export function* botActions<
	TView,
	TAction,
	TTrait extends string = string,
	TBot extends AnyBotContext<TTrait> = BotContext<TTrait>,
>(
	view: TView,
	sources: readonly BotActionSource<TView, TAction, TTrait, TBot>[],
	options: Omit<RankOptions<TAction, TTrait>, 'bot'> & { bot: TBot },
): Generator<RankedCandidate<TAction>> {
	const { bot } = options;
	function* all(): Generator<BotCandidate<TAction, TTrait>> {
		for (const source of sources)
			yield* typeof source === 'function'
				? source(view, bot)
				: source.collect(view, bot);
	}
	yield* rankCandidates(all(), options);
}
