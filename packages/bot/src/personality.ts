import { createGameRandom, type GameRandom, type TurnState } from '@bame/core';

/** Tuning for one difficulty level. */
export interface BotDifficultySpec {
	/**
	 * Maximum ± random noise added to optional utilities, so weaker levels
	 * occasionally prefer a worse move. Needs a seeded profile.
	 */
	jitter: number;
}

/** A game's difficulty ladder; its keys are the difficulty ids. */
export type BotDifficultyTable<TDifficulty extends string = string> = Readonly<
	Record<TDifficulty, BotDifficultySpec>
>;

/**
 * Declare a game's own difficulty levels (e.g. add `'brutal'` or rename to
 * `'casual' | 'expert'`). Heuristics can branch on the resulting union with
 * full type safety: `DifficultyOf<typeof difficulties>`.
 */
export function defineBotDifficulties<const T extends BotDifficultyTable>(
	table: T,
): T {
	for (const [id, spec] of Object.entries<BotDifficultySpec>(table))
		if (!Number.isFinite(spec.jitter) || spec.jitter < 0)
			throw new Error(`Invalid bot difficulty jitter: ${id}`);
	return table;
}

export type DifficultyOf<T extends BotDifficultyTable> = keyof T & string;

/** Built-in ladder: `easy` wanders (±4.5), `normal` barely (±1), `hard` never. */
export const DEFAULT_BOT_DIFFICULTIES = defineBotDifficulties({
	easy: { jitter: 4.5 },
	normal: { jitter: 1 },
	hard: { jitter: 0 },
});
export type BotDifficulty = DifficultyOf<typeof DEFAULT_BOT_DIFFICULTIES>;

/** Narrow untrusted input (lobby config, URL params) to a difficulty id of `table`. */
export function isBotDifficulty<T extends BotDifficultyTable>(
	table: T,
	value: unknown,
): value is DifficultyOf<T> {
	return typeof value === 'string' && Object.hasOwn(table, value);
}

/** Per-trait preference in `[-1, 1]`; missing traits are neutral (`0`). */
export type BotTraitWeights<TTrait extends string = string> = Partial<
	Record<TTrait, number>
>;

/**
 * Minimal personality contract. Games extend it with their own presentation
 * metadata (`name`, `description`, `icon`, message references, ...).
 */
export interface BotPersonality<TTrait extends string = string> {
	id: string;
	weights: BotTraitWeights<TTrait>;
	/** Eligible for automatic balanced rotation when adding bots in a lobby. */
	balancedPool?: boolean;
}

/** Serializable lobby/seat configuration for one bot. */
export interface BotProfile<TDifficulty extends string = BotDifficulty> {
	difficulty: TDifficulty;
	personality: string;
	/** Deterministic seed used to break ties and vary decisions across matches. */
	seed?: string;
}

/** Resolved per-decision context handed to every heuristic. */
export interface BotContext<
	TTrait extends string = string,
	TPersonality extends BotPersonality<TTrait> = BotPersonality<TTrait>,
	TDifficulty extends string = BotDifficulty,
> {
	difficulty: TDifficulty;
	personality: TPersonality;
	/** Present only for seeded profiles; absent means fully deterministic play. */
	random?: GameRandom;
}

export type PersonalityCatalog<P extends { id: string } = BotPersonality> =
	| Readonly<Record<string, P>>
	| readonly P[];

export function clampWeight(value: number): number {
	return Math.max(-1, Math.min(1, value));
}

/** Bounded additive bias from a personality's weights on an action's tags. */
export function traitBias<TTrait extends string>(
	personality: Pick<BotPersonality<TTrait>, 'weights'>,
	tags?: readonly TTrait[],
	scale = 3.5,
): number {
	if (!tags?.length) return 0;
	let sum = 0;
	for (const tag of tags) sum += personality.weights[tag] ?? 0;
	return clampWeight(sum / tags.length) * scale;
}

const toRecord = <P extends { id: string }>(
	catalog: PersonalityCatalog<P>,
): Readonly<Record<string, P>> =>
	Array.isArray(catalog)
		? Object.fromEntries(catalog.map((p) => [p.id, p]))
		: (catalog as Readonly<Record<string, P>>);

export const BALANCED_PERSONALITY: BotPersonality = Object.freeze({
	id: 'balanced',
	balancedPool: true,
	weights: Object.freeze({}),
});

/**
 * Look up `id`, falling back to `'balanced'`, then to the first entry, then to
 * `fallback` (a neutral built-in personality by default).
 */
export function resolvePersonality<P extends BotPersonality>(
	catalog: PersonalityCatalog<P>,
	id?: string,
	fallback: P = BALANCED_PERSONALITY as P,
): P {
	const personalities = toRecord(catalog);
	if (id !== undefined && Object.hasOwn(personalities, id))
		return personalities[id];
	if (Object.hasOwn(personalities, 'balanced')) return personalities.balanced;
	return Object.values(personalities)[0] ?? fallback;
}

export type ResolveBotContextOptions<
	P extends BotPersonality,
	TDifficulty extends string = BotDifficulty,
> = {
	personalities: PersonalityCatalog<P>;
	botId: string;
	profile?: BotProfile<NoInfer<TDifficulty>>;
	/** Turn cursor mixed into the seed so every decision gets its own stream. */
	turn?: Pick<TurnState, 'number' | 'movesMade'>;
	/** The game's difficulty ladder (default `DEFAULT_BOT_DIFFICULTIES`). */
	difficulties?: BotDifficultyTable<TDifficulty>;
	/** Personality used when the catalog is empty. */
	fallbackPersonality?: P;
} & DefaultDifficultyOption<NoInfer<TDifficulty>>;

/**
 * Difficulty used without a profile or for unknown profile levels. Optional
 * (falling back to `'normal'`) only when the ladder contains `'normal'`.
 */
type DefaultDifficultyOption<TDifficulty extends string> =
	'normal' extends TDifficulty
		? { defaultDifficulty?: TDifficulty }
		: { defaultDifficulty: TDifficulty };

/**
 * Resolve a profile into a decision context. Seeded profiles get a PRNG keyed on
 * `seed:turn:movesMade:botId`, so replays and reloads make identical choices.
 * Unknown difficulties (stale lobby config) resolve to `defaultDifficulty`.
 */
export function resolveBotContext<
	P extends BotPersonality,
	TDifficulty extends string = BotDifficulty,
>(
	options: ResolveBotContextOptions<P, TDifficulty>,
): BotContext<P extends BotPersonality<infer T> ? T : string, P, TDifficulty> {
	const { personalities, profile, botId, turn } = options;
	const difficulties: BotDifficultyTable =
		options.difficulties ?? DEFAULT_BOT_DIFFICULTIES;
	// `'normal'` is only reachable when the ladder contains it (see DefaultDifficultyOption).
	const fallback = (options.defaultDifficulty ?? 'normal') as TDifficulty;
	const personality = resolvePersonality(
		personalities,
		profile?.personality ?? 'balanced',
		options.fallbackPersonality,
	);
	if (!profile) return { difficulty: fallback, personality };
	return {
		difficulty: isBotDifficulty(difficulties, profile.difficulty)
			? profile.difficulty
			: fallback,
		personality,
		...(profile.seed === undefined
			? {}
			: {
					random: createGameRandom(
						[profile.seed, turn?.number ?? 0, turn?.movesMade ?? 0, botId].join(
							':',
						),
					),
				}),
	};
}

/**
 * Choose the least-used personality from the balanced pool (or every
 * personality when none is flagged), so lobby rosters spread styles evenly.
 * `'balanced'` loses ties so rosters prefer distinctive play styles.
 */
export function pickBalancedPersonality(
	catalog: PersonalityCatalog<Pick<BotPersonality, 'id' | 'balancedPool'>>,
	usedPersonalities: readonly string[] = [],
): string {
	const all = Object.values(toRecord(catalog));
	const flagged = all.filter((p) => p.balancedPool);
	const pool = flagged.length ? flagged : all;
	if (!pool.length) return 'balanced';
	const counts = new Map<string, number>();
	for (const id of usedPersonalities) counts.set(id, (counts.get(id) ?? 0) + 1);
	const ranked = [...pool].sort((a, b) => {
		const diff = (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0);
		if (diff !== 0) return diff;
		if (a.id === 'balanced' && b.id !== 'balanced') return 1;
		if (b.id === 'balanced' && a.id !== 'balanced') return -1;
		return 0;
	});
	return ranked[0].id;
}

/** Trait-weight deltas keyed by personality id, contributed by an expansion/module. */
export type PersonalityDeltas<TTrait extends string = string> = Readonly<
	Record<string, BotTraitWeights<TTrait>>
>;

export interface ApplyPersonalityDeltasOptions<TTrait extends string> {
	/** Known traits; unknown delta keys throw when provided. */
	traits?: readonly TTrait[];
	/** Label used in error messages (e.g. the module id). */
	source?: string;
}

/**
 * Patch personality weights with additive, clamped deltas (e.g. an expansion
 * making `'warlord'` care more about `'naval'`). Returns a new catalog record;
 * inputs are left untouched. Unknown personalities, unknown traits (when
 * `traits` is given) and non-finite deltas throw.
 */
export function applyPersonalityDeltas<
	TTrait extends string,
	P extends BotPersonality<TTrait>,
>(
	catalog: PersonalityCatalog<P>,
	deltas: PersonalityDeltas<TTrait>,
	options: ApplyPersonalityDeltasOptions<TTrait> = {},
): Record<string, P> {
	const next: Record<string, P> = { ...toRecord(catalog) };
	const label = options.source ? `${options.source}:` : '';
	const known = options.traits ? new Set<string>(options.traits) : undefined;
	for (const [id, patch] of Object.entries(deltas)) {
		if (!Object.hasOwn(next, id))
			throw new Error(`Unknown personality delta target: ${label}${id}`);
		const target = next[id];
		const weights: BotTraitWeights<TTrait> = { ...target.weights };
		for (const [trait, delta] of Object.entries(patch) as [
			TTrait,
			number | undefined,
		][]) {
			if (delta === undefined) continue;
			if ((known && !known.has(trait)) || !Number.isFinite(delta))
				throw new Error(
					`Invalid personality delta: ${label}${id}.${String(trait)}`,
				);
			weights[trait] = clampWeight((weights[trait] ?? 0) + delta);
		}
		next[id] = { ...target, weights };
	}
	return next;
}

/** Constraint accepting any difficulty union (`BotContext` defaults to `BotDifficulty`). */
export type AnyBotContext<TTrait extends string = string> = BotContext<
	TTrait,
	BotPersonality<TTrait>,
	string
>;

/**
 * Assert every weight names a known trait and lies in `[-1, 1]` (e.g. after
 * compiling module catalogs). Throws `Invalid personality weight: id.trait`.
 */
export function validatePersonalities<TTrait extends string>(
	catalog: PersonalityCatalog<BotPersonality<TTrait>>,
	traits: readonly TTrait[],
): void {
	const known = new Set<string>(traits);
	for (const personality of Object.values(toRecord(catalog)))
		for (const [trait, weight] of Object.entries(personality.weights))
			if (
				!known.has(trait) ||
				typeof weight !== 'number' ||
				!Number.isFinite(weight) ||
				weight < -1 ||
				weight > 1
			)
				throw new Error(
					`Invalid personality weight: ${personality.id}.${trait}`,
				);
}
