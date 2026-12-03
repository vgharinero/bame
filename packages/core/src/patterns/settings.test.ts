import { describe, expect, it } from 'vitest';
import { BameError } from '../engine/errors.js';
import {
	booleanField,
	choiceField,
	createStandardSchema,
	defineSettings,
	describeConfiguration,
	listField,
	numberField,
	setting,
	textField,
} from './index.js';

describe('@bame/core/patterns settings & describeConfiguration', () => {
	it('declares settings with defaults, scopes, UI metadata, and strict validation', () => {
		const rules = defineSettings({
			victoryTarget: {
				...numberField({ min: 1, max: 20 }),
				default: 10,
				label: 'Victory points',
				description: 'Points required to win',
				scope: 'live',
				group: 'victory',
				order: 1,
			},
			discardFraction: {
				...numberField({
					min: 0,
					max: 1,
					integer: false,
					step: 5,
					unit: 'percent',
				}),
				default: 0.5,
				label: 'Discard fraction',
				scope: 'live',
			},
			robberEnabled: {
				...booleanField(),
				default: true,
				label: 'Enable robber',
				scope: 'setup',
			},
			mapMode: {
				...choiceField({
					options: ['standard', 'archipelago'],
					optionLabels: { standard: 'Standard', archipelago: 'Archipelago' },
				}),
				default: 'standard',
				label: 'Map mode',
				scope: 'setup',
				visibleWhen: { setting: 'robberEnabled', equals: true },
			},
			internalFlag: {
				...booleanField(),
				default: false,
				label: 'Internal flag',
				scope: 'live',
				hidden: true,
			},
		});

		expect(rules.defaults).toEqual({
			victoryTarget: 10,
			discardFraction: 0.5,
			robberEnabled: true,
			mapMode: 'standard',
			internalFlag: false,
		});
		expect(rules.fields.victoryTarget).toMatchObject({
			type: 'number',
			min: 1,
			max: 20,
			integer: true,
			step: 1,
			scope: 'live',
			group: 'victory',
			order: 1,
		});
		expect(rules.fields.mapMode.visibleWhen).toEqual({
			setting: 'robberEnabled',
			equals: true,
		});

		const resolved = rules.resolve({
			victoryTarget: 12,
			mapMode: 'archipelago',
		});
		expect(resolved.victoryTarget).toBe(12);
		expect(resolved.mapMode).toBe('archipelago');
		expect(resolved.robberEnabled).toBe(true);

		expect(rules.parsePartial({ victoryTarget: 15 })).toEqual({
			victoryTarget: 15,
		});

		expect(() => rules.parse({ victoryTarget: 99 })).toThrow(BameError);
		expect(() =>
			rules.resolve({ unknownField: 1 } as Record<string, unknown>),
		).toThrow(BameError);
		expect(rules.safeParsePartial({ victoryTarget: 0 }).issues).toBeDefined();
	});

	it('supports custom Standard Schema validators (including transforms and async rejection)', () => {
		const trimmedTag = createStandardSchema<string, string>((value) =>
			typeof value === 'string' && value.trim().length >= 2
				? { value: value.trim().toUpperCase() }
				: { issues: [{ message: 'Tag must be at least 2 characters' }] },
		);

		const settings = defineSettings({
			tag: setting({
				default: 'ab',
				schema: trimmedTag,
				type: 'text',
				label: 'Tag',
				scope: 'setup',
			}),
			code: {
				...textField({ minLength: 2, maxLength: 6, pattern: /^[a-z0-9]+$/ }),
				default: 'abc1',
				label: 'Code',
				scope: 'setup',
			},
			rolls: {
				...listField({
					itemSchema: numberField({ min: 2, max: 12 }).schema,
					minLength: 1,
					unique: true,
				}),
				default: [7],
				label: 'Trigger rolls',
				scope: 'live',
			},
		});

		expect(settings.resolve({ tag: ' mid ' })).toEqual({
			tag: 'MID',
			code: 'abc1',
			rolls: [7],
		});
		expect(
			settings.safeParse({ tag: 'x', code: 'abc1', rolls: [7] }).issues,
		).toBeDefined();
		expect(
			settings.safeParse({ tag: 'ok', code: 'BAD!', rolls: [7] }).issues,
		).toBeDefined();
		expect(
			settings.safeParse({ tag: 'ok', code: 'abc1', rolls: [7, 7] }).issues,
		).toBeDefined();
		expect(() =>
			defineSettings({
				broken: {
					...numberField({ min: 5 }),
					default: 1,
					label: 'Broken',
					scope: 'setup',
				},
			}),
		).toThrow(BameError);
	});

	it('describes visible settings with scenario notes and module fields as pure JSON', () => {
		const gameSettings = defineSettings({
			victoryTarget: {
				...numberField({ min: 1 }),
				default: 10,
				label: 'Victory target',
				description: 'Default description',
				scope: 'live',
			},
			secretDebug: {
				...booleanField(),
				default: false,
				label: 'Hidden',
				scope: 'live',
				hidden: true,
			},
		});

		const expansionSettings = defineSettings({
			pirateStrength: {
				...numberField({ min: 1, max: 5 }),
				default: 2,
				label: 'Pirate strength',
				scope: 'setup',
			},
		});

		const described = describeConfiguration({
			settings: gameSettings,
			values: { victoryTarget: 14 },
			notes: {
				victoryTarget: {
					description: 'Fixed by scenario',
					readOnly: true,
				},
			},
			modules: [
				{
					id: 'seafarers',
					name: 'Seafarers',
					settings: expansionSettings,
				},
			],
			moduleValues: {
				seafarers: { pirateStrength: 4 },
			},
		});

		expect(described.settings.secretDebug).toBeUndefined();
		expect(described.settings.victoryTarget).toMatchObject({
			label: 'Victory target',
			description: 'Fixed by scenario',
			readOnly: true,
			scope: 'live',
			value: 14,
		});
		expect(described.modules).toEqual([
			{
				id: 'seafarers',
				name: 'Seafarers',
				fields: {
					pirateStrength: {
						type: 'number',
						min: 1,
						max: 5,
						integer: true,
						step: 1,
						label: 'Pirate strength',
						scope: 'setup',
						value: 4,
					},
				},
				values: { pirateStrength: 4 },
			},
		]);
		expect(() => JSON.stringify(described)).not.toThrow();
	});
});
