import { createGameRandom } from '@bame/core';
import type { ActionUtility } from '@bame/core/patterns';
import { describe, expect, it, vi } from 'vitest';
import type { BotContext, BotPersonality } from './personality.js';
import {
	actionSource,
	type BotCandidate,
	botActions,
	rankCandidates,
	utilitySource,
} from './utility.js';

type Trait = 'economy' | 'aggression';
const neutral: BotPersonality<Trait> = { id: 'balanced', weights: {} };
const warlord: BotPersonality<Trait> = {
	id: 'warlord',
	weights: { aggression: 1, economy: -1 },
};
const bot = (
	overrides: Partial<BotContext<Trait>> = {},
): BotContext<Trait> => ({
	difficulty: 'hard',
	personality: neutral,
	...overrides,
});
const keys = <T>(ranked: { action: T }[]) => ranked.map((r) => r.action);

describe('rankCandidates', () => {
	it('orders by priority tier before utility', () => {
		const ranked = rankCandidates<string>([
			{ action: 'optional', utility: 99 },
			{ action: 'fallback', utility: 500, priority: 'fallback' },
			{ action: 'required', utility: -5, priority: 'required' },
		]);
		expect(keys(ranked)).toEqual(['required', 'optional', 'fallback']);
	});

	it('prunes negative optional utilities but keeps required/fallback', () => {
		const ranked = rankCandidates<string>([
			{ action: 'bad', utility: -1 },
			{ action: 'zero', utility: 0 },
			{ action: 'last-resort', utility: -10, priority: 'fallback' },
		]);
		expect(keys(ranked)).toEqual(['zero', 'last-resort']);
		expect(
			keys(
				rankCandidates([{ action: 'bad', utility: -1 }], {
					pruneNegative: false,
				}),
			),
		).toEqual(['bad']);
	});

	it('filters with isAllowed before evaluating lazy utilities', () => {
		const expensive = vi.fn(() => 10);
		const ranked = rankCandidates<string>(
			[
				{ action: 'illegal', utility: expensive },
				{ action: 'legal', utility: () => 1 },
			],
			{ isAllowed: (action) => action !== 'illegal' },
		);
		expect(keys(ranked)).toEqual(['legal']);
		expect(expensive).not.toHaveBeenCalled();
	});

	it('applies trait bias only to optional, non-confident candidates', () => {
		const candidates: BotCandidate<string, Trait>[] = [
			{ action: 'build', utility: 10, tags: ['economy'] },
			{ action: 'attack', utility: 8, tags: ['aggression'] },
			{ action: 'win', utility: 9, tags: ['economy'] },
		];
		expect(keys(rankCandidates(candidates, { bot: bot() }))).toEqual([
			'build',
			'win',
			'attack',
		]);
		const ranked = rankCandidates(candidates, {
			bot: bot({ personality: warlord }),
			isConfident: (u) => u === 9,
		});
		expect(keys(ranked)).toEqual(['attack', 'win', 'build']);
		expect(ranked[0]).toMatchObject({ baseUtility: 8, utility: 11.5 });
		expect(ranked[1]).toMatchObject({ baseUtility: 9, utility: 9 });
	});

	it('scales jitter by difficulty and only when seeded', () => {
		const candidates = Array.from({ length: 6 }, (_, i) => ({
			action: `a${i}`,
			utility: 10 + i * 0.5,
		}));
		const sorted = ['a5', 'a4', 'a3', 'a2', 'a1', 'a0'];
		// Unseeded: deterministic and jitter-free regardless of difficulty.
		expect(
			keys(rankCandidates(candidates, { bot: bot({ difficulty: 'easy' }) })),
		).toEqual(sorted);
		// Seeded hard: still no jitter.
		const hard = rankCandidates(candidates, {
			bot: bot({ random: createGameRandom('x') }),
		});
		expect(keys(hard)).toEqual(sorted);
		expect(hard.every((r) => r.utility === r.baseUtility)).toBe(true);
		// Seeded easy: jittered within ±4.5 and reproducible.
		const easy = () =>
			rankCandidates(candidates, {
				bot: bot({ difficulty: 'easy', random: createGameRandom('x') }),
			});
		expect(easy()).toEqual(easy());
		for (const r of easy())
			expect(Math.abs(r.utility - r.baseUtility)).toBeLessThanOrEqual(4.5);
		expect(easy().some((r) => r.utility !== r.baseUtility)).toBe(true);
		// Game-defined ladders override the built-in jitter.
		const custom = rankCandidates(candidates, {
			bot: bot({ difficulty: 'easy', random: createGameRandom('x') }),
			difficulties: { easy: { jitter: 0 } },
		});
		expect(keys(custom)).toEqual(sorted);
	});

	it('breaks exact ties canonically and de-duplicates actions', () => {
		const ranked = rankCandidates([
			{ action: { move: 'b', args: [1] }, utility: 1 },
			{ action: { args: [1], move: 'a' }, utility: 1 },
			{ action: { move: 'a', args: [1] }, utility: 0.5 },
		]);
		expect(keys(ranked)).toEqual([
			{ args: [1], move: 'a' },
			{ move: 'b', args: [1] },
		]);
	});

	it('carries step metadata and rejects non-finite utilities', () => {
		const [ranked] = rankCandidates([
			{
				action: 'x',
				utility: 1,
				usageKey: 'k',
				maxUsesPerTurn: 2,
				retryOn: ['HIDDEN'],
			},
		]);
		expect(ranked).toMatchObject({
			usageKey: 'k',
			maxUsesPerTurn: 2,
			retryOn: ['HIDDEN'],
		});
		expect(() =>
			rankCandidates([{ action: 'x', utility: Number.NaN }]),
		).toThrow('Non-finite bot utility');
	});
});

describe('utilitySource / actionSource / botActions', () => {
	interface View {
		gold: number;
		targets: string[];
	}
	type Bot = BotContext<Trait>;
	const attack: ActionUtility<string, View, Bot, Trait> = {
		candidates: (view) => view.targets,
		utility: (view, target) => (target === 'weak' ? 20 : 5) - view.gold,
		tags: ['aggression'],
		maxUsesPerTurn: 1,
	};
	const pass: ActionUtility<null, View, Bot, Trait> = {
		candidates: () => [null],
		utility: () => 0,
		priority: 'fallback',
	};

	it('expands heuristics into ranked engine actions', () => {
		const sources = [
			utilitySource(attack, (target) => ({ move: 'attack', args: [target] }), {
				usageKey: 'attack',
				retryOn: ['HIDDEN_DEFENSE'],
			}),
			utilitySource(pass, () => ({ move: 'pass', args: [] })),
			(view: View) => [
				{ action: { move: 'buy', args: [] }, utility: view.gold },
			],
		];
		const view: View = { gold: 3, targets: ['weak', 'strong'] };
		const ranked = [...botActions(view, sources, { bot: bot() })];
		expect(ranked.map((r) => r.action)).toEqual([
			{ move: 'attack', args: ['weak'] },
			{ move: 'buy', args: [] },
			{ move: 'attack', args: ['strong'] },
			{ move: 'pass', args: [] },
		]);
		expect(ranked[0]).toMatchObject({
			usageKey: 'attack',
			maxUsesPerTurn: 1,
			retryOn: ['HIDDEN_DEFENSE'],
			priority: 'optional',
		});
		expect(ranked[3].priority).toBe('fallback');
	});

	it('reads core action definitions', () => {
		const toAction = (payload: unknown) => ({ move: 'act', args: [payload] });
		const respond = actionSource<View, ReturnType<typeof toAction>, Trait, Bot>(
			{
				id: 'respond',
				permission: 'waiting',
				hiddenRejections: ['HIDDEN'],
				ai: { candidates: () => ['yes'], utility: () => -5 },
			},
			toAction,
		);
		const [candidate] = [...respond.collect({ gold: 0, targets: [] }, bot())];
		expect(candidate).toMatchObject({
			action: { move: 'act', args: ['yes'] },
			priority: 'required',
			retryOn: ['HIDDEN'],
			usageKey: 'respond',
		});
		expect([
			...actionSource({ id: 'manual' }, toAction).collect(
				{ gold: 0, targets: [] },
				bot(),
			),
		]).toEqual([]);
	});
});
