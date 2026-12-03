import { createGameRandom } from '@bame/core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
	applyPersonalityDeltas,
	type BotContext,
	type BotDifficulty,
	type BotPersonality,
	DEFAULT_BOT_DIFFICULTIES,
	type DifficultyOf,
	defineBotDifficulties,
	isBotDifficulty,
	pickBalancedPersonality,
	resolveBotContext,
	resolvePersonality,
	traitBias,
	validatePersonalities,
} from './personality.js';

type Trait = 'economy' | 'aggression' | 'trade';
const catalog: BotPersonality<Trait>[] = [
	{ id: 'balanced', balancedPool: true, weights: {} },
	{ id: 'merchant', balancedPool: true, weights: { trade: 0.9, economy: 0.5 } },
	{ id: 'warlord', balancedPool: true, weights: { aggression: 0.95 } },
	{ id: 'chaos', weights: { aggression: 1, trade: -1 } },
];

describe('traitBias', () => {
	it('averages tag weights, clamps, and scales', () => {
		expect(traitBias(catalog[1], ['trade'])).toBeCloseTo(0.9 * 3.5);
		expect(traitBias(catalog[1], ['trade', 'aggression'])).toBeCloseTo(
			0.45 * 3.5,
		);
		expect(traitBias(catalog[1], [])).toBe(0);
		expect(traitBias(catalog[1])).toBe(0);
		expect(traitBias({ weights: { trade: 5 } }, ['trade'], 2)).toBe(2);
	});
});

describe('resolvePersonality', () => {
	it('falls back to balanced, then the first entry, then a neutral default', () => {
		expect(resolvePersonality(catalog, 'warlord').id).toBe('warlord');
		expect(resolvePersonality(catalog, 'missing').id).toBe('balanced');
		expect(resolvePersonality({ x: catalog[2] }, 'missing').id).toBe('warlord');
		expect(resolvePersonality({}, 'missing')).toMatchObject({
			id: 'balanced',
			weights: {},
		});
		// Inherited keys never resolve.
		expect(resolvePersonality(catalog, 'toString').id).toBe('balanced');
	});
});

describe('resolveBotContext', () => {
	it('is deterministic without a profile', () => {
		const ctx = resolveBotContext({ personalities: catalog, botId: 'b1' });
		expectTypeOf(ctx.difficulty).toEqualTypeOf<BotDifficulty>();
		// Annotated results (as games wrap this) keep the built-in ladder.
		const annotated: BotContext<Trait> = resolveBotContext({
			personalities: catalog,
			botId: 'b1',
		});
		expectTypeOf(annotated.difficulty).toEqualTypeOf<BotDifficulty>();
		expect(ctx.difficulty).toBe('normal');
		expect(ctx.personality.id).toBe('balanced');
		expect(ctx.random).toBeUndefined();
	});

	it('seeds a stream per turn cursor and bot', () => {
		const base = {
			personalities: catalog,
			botId: 'b1',
			profile: { difficulty: 'hard', personality: 'merchant', seed: 's' },
			turn: { number: 3, movesMade: 1 },
		} as const;
		const ctx = resolveBotContext(base);
		expect(ctx.difficulty).toBe('hard');
		expect(ctx.personality.id).toBe('merchant');
		expect(ctx.random?.next()).toBe(createGameRandom('s:3:1:b1').next());
		expect(resolveBotContext(base).random?.next()).toBe(
			resolveBotContext(base).random?.next(),
		);
		expect(resolveBotContext({ ...base, botId: 'b2' }).random?.next()).not.toBe(
			resolveBotContext(base).random?.next(),
		);
		expect(
			resolveBotContext({
				...base,
				profile: { ...base.profile, seed: undefined },
			}).random,
		).toBeUndefined();
	});
});

describe('pickBalancedPersonality', () => {
	it('rotates the least-used balanced-pool personality, preferring distinct styles', () => {
		expect(pickBalancedPersonality(catalog)).toBe('merchant');
		expect(pickBalancedPersonality(catalog, ['merchant'])).toBe('warlord');
		expect(pickBalancedPersonality(catalog, ['merchant', 'warlord'])).toBe(
			'balanced',
		);
		// 'chaos' is outside the balanced pool.
		expect(
			pickBalancedPersonality(catalog, ['merchant', 'warlord', 'balanced']),
		).toBe('merchant');
	});

	it('uses every personality when none is flagged and handles empty catalogs', () => {
		expect(pickBalancedPersonality([{ id: 'a' }, { id: 'b' }], ['a'])).toBe(
			'b',
		);
		expect(pickBalancedPersonality({})).toBe('balanced');
	});
});

describe('applyPersonalityDeltas', () => {
	it('adds clamped deltas without mutating the input', () => {
		const patched = applyPersonalityDeltas(
			catalog,
			{ merchant: { trade: 0.5, aggression: -0.2 } },
			{ traits: ['economy', 'aggression', 'trade'], source: 'expansion' },
		);
		expect(patched.merchant.weights).toEqual({
			trade: 1,
			economy: 0.5,
			aggression: -0.2,
		});
		expect(catalog[1].weights).toEqual({ trade: 0.9, economy: 0.5 });
		expect(patched.warlord).toBe(catalog[2]);
	});

	it('rejects unknown personalities, unknown traits and non-finite deltas', () => {
		expect(() =>
			applyPersonalityDeltas(
				catalog,
				{ pirate: { trade: 1 } },
				{ source: 'm' },
			),
		).toThrow('Unknown personality delta target: m:pirate');
		expect(() =>
			applyPersonalityDeltas(
				catalog,
				// biome-ignore lint/suspicious/noExplicitAny: invalid trait on purpose
				{ merchant: { naval: 1 } as any },
				{ traits: ['trade'] },
			),
		).toThrow('Invalid personality delta: merchant.naval');
		expect(() =>
			applyPersonalityDeltas(catalog, { merchant: { trade: Number.NaN } }),
		).toThrow('Invalid personality delta');
	});
});

describe('difficulty ladders', () => {
	const ladder = defineBotDifficulties({
		casual: { jitter: 6 },
		expert: { jitter: 0 },
	});
	type Level = DifficultyOf<typeof ladder>;

	it('narrows untrusted input to a level of the ladder', () => {
		expect(isBotDifficulty(ladder, 'casual')).toBe(true);
		expect(isBotDifficulty(ladder, 'normal')).toBe(false);
		expect(isBotDifficulty(ladder, 'toString')).toBe(false);
		expect(isBotDifficulty(DEFAULT_BOT_DIFFICULTIES, 'hard')).toBe(true);
		expect(() => defineBotDifficulties({ bad: { jitter: -1 } })).toThrow(
			'Invalid bot difficulty jitter: bad',
		);
	});

	it('resolves game ladders, requiring a default when "normal" is absent', () => {
		const ctx = resolveBotContext({
			personalities: catalog,
			botId: 'b1',
			difficulties: ladder,
			defaultDifficulty: 'expert',
			profile: { difficulty: 'casual', personality: 'warlord' },
		});
		const level: Level = ctx.difficulty;
		expect(level).toBe('casual');
		// Stale/unknown levels from lobby config resolve to the default.
		const stale = resolveBotContext({
			personalities: catalog,
			botId: 'b1',
			difficulties: ladder,
			defaultDifficulty: 'expert',
			profile: { difficulty: 'hard' as Level, personality: 'warlord' },
		});
		expect(stale.difficulty).toBe('expert');
		// @ts-expect-error defaultDifficulty is mandatory for ladders without 'normal'
		resolveBotContext({
			personalities: catalog,
			botId: 'b1',
			difficulties: ladder,
		});
		// Ladders that keep 'normal' keep the implicit fallback.
		const extended = resolveBotContext({
			personalities: catalog,
			botId: 'b1',
			difficulties: defineBotDifficulties({
				normal: { jitter: 1 },
				brutal: { jitter: 0 },
			}),
		});
		expect(extended.difficulty).toBe('normal');
	});
});

describe('validatePersonalities', () => {
	it('accepts known traits within range and rejects the rest', () => {
		expect(() =>
			validatePersonalities(catalog, ['economy', 'aggression', 'trade']),
		).not.toThrow();
		expect(() => validatePersonalities(catalog, ['economy'])).toThrow(
			'Invalid personality weight: merchant.trade',
		);
		expect(() =>
			validatePersonalities([{ id: 'x', weights: { trade: 1.5 } }], ['trade']),
		).toThrow('Invalid personality weight: x.trade');
	});
});
