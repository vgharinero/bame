import { describe, expect, it } from 'vitest';
import { BameError } from '../engine/errors.js';
import { keepTurn } from '../engine/invalid.js';
import {
	createActionDefiner,
	createStandardSchema,
	defineAction,
	parseActionPayload,
	resolveActionInteraction,
	safeParseActionPayload,
} from './index.js';

describe('@bame/core/patterns defineAction', () => {
	it('infers input vs transformed output payload types across execute, canPerform, and ai', () => {
		const gainSchema = createStandardSchema<
			{ amount: number },
			{ doubled: number }
		>((value) => {
			if (
				typeof value !== 'object' ||
				value === null ||
				typeof (value as { amount?: unknown }).amount !== 'number'
			) {
				return { issues: [{ message: 'Expected { amount: number }' }] };
			}
			const amount = (value as { amount: number }).amount;
			return { value: { doubled: amount * 2 } };
		});

		interface TestCtx {
			total: number;
		}
		interface TestView {
			limit: number;
		}
		interface TestRules {
			allowCustom: boolean;
		}
		interface TestBot {
			aggression: number;
		}

		const defineGameAction = createActionDefiner<{
			context: TestCtx;
			view: TestView;
			rules: TestRules;
			bot: TestBot;
			phase: 'main' | 'combat';
			extra: { display?: 'hidden' | 'after-hand' };
		}>();

		const gainAction = defineGameAction({
			id: 'gain',
			name: { key: 'actions.gain' },
			phases: ['main'],
			display: 'after-hand',
			reversible: true,
			schema: gainSchema,
			interaction: {
				kind: 'fields',
				fields: [{ key: 'amount', label: 'Amount', kind: 'number' }],
			},
			interactionFor: (rules) =>
				rules.allowCustom
					? { kind: 'custom', rendererId: 'gain-modal' }
					: { kind: 'confirm' },
			canPerform: (view, payload) => payload.doubled <= view.limit,
			execute: (ctx, payload) => {
				ctx.total += payload.doubled;
				return keepTurn();
			},
			ai: {
				priority: 'optional',
				candidates: () => [{ amount: 3 }],
				utility: (_view, payload, bot) =>
					payload.amount * (bot?.aggression ?? 1),
			},
		});

		const ctx: TestCtx = { total: 0 };
		const parsed = parseActionPayload(gainAction, { amount: 4 }) as {
			doubled: number;
		};
		expect(parsed).toEqual({ doubled: 8 });
		expect(gainAction.canPerform?.({ limit: 10 }, parsed)).toBe(true);
		gainAction.execute(ctx, parsed);
		expect(ctx.total).toBe(8);
		expect(gainAction.ai?.candidates({ limit: 10 })).toEqual([{ amount: 3 }]);
		expect(
			gainAction.ai?.utility({ limit: 10 }, { amount: 3 }, { aggression: 2 }),
		).toBe(6);
		expect(resolveActionInteraction(gainAction, { allowCustom: true })).toEqual(
			{ kind: 'custom', rendererId: 'gain-modal' },
		);
		expect(
			resolveActionInteraction(gainAction, { allowCustom: false }),
		).toEqual({ kind: 'confirm' });

		expect(
			safeParseActionPayload(gainAction, { amount: 'bad' }).issues,
		).toBeDefined();
		expect(() => parseActionPayload(gainAction, null)).toThrow(BameError);
	});

	it('works standalone without createActionDefiner and supports domain-narrowed board targets & field kinds', () => {
		const moveSchema = createStandardSchema<
			{ territory: string },
			{ territory: string }
		>((v) =>
			typeof v === 'object' &&
			v !== null &&
			typeof (v as { territory?: unknown }).territory === 'string'
				? { value: v as { territory: string } }
				: { issues: [{ message: 'Expected territory' }] },
		);

		const reinforce = defineAction({
			id: 'reinforce',
			name: 'Reinforce',
			schema: moveSchema,
			interaction: {
				kind: 'board',
				target: 'territory',
				key: 'territory',
			},
			execute: (_ctx, payload) => {
				expect(payload.territory).toBe('nordmark');
			},
		});

		const defineRiskAction = createActionDefiner<{
			phase: 'reinforce' | 'attack';
			fieldKind: 'territory' | 'number';
			boardTarget: 'territory' | 'border';
		}>();

		const deploy = defineRiskAction({
			id: 'deploy',
			name: 'Deploy',
			phases: ['reinforce'],
			schema: moveSchema,
			interaction: {
				kind: 'board',
				target: 'territory',
				key: 'territory',
				next: {
					kind: 'fields',
					fields: [{ key: 'armies', label: 'Armies', kind: 'number' }],
				},
			},
			execute: (_ctx, payload) => {
				expect(payload.territory).toBe('nordmark');
			},
		});

		expect(resolveActionInteraction(reinforce, {})).toEqual({
			kind: 'board',
			target: 'territory',
			key: 'territory',
		});
		expect(resolveActionInteraction(deploy, {})?.kind).toBe('board');
		reinforce.execute({}, { territory: 'nordmark' });
		deploy.execute({}, { territory: 'nordmark' });
	});
});
