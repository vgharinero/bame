import { describe, expect, it } from 'vitest';
import { BameError } from '../engine/errors.js';
import {
	booleanField,
	type CatalogModule,
	compileCatalog,
	configureModules,
	defineSettings,
	numberField,
} from './index.js';

interface TestCard {
	id: string;
	cost: number;
	tags?: string[];
}

interface TestUnit {
	id: string;
	strength: number;
}

type TestRegistries = {
	cards: Record<string, TestCard>;
	units: Record<string, TestUnit>;
};

interface TestRules extends Record<string, unknown> {
	victoryPoints: number;
	startingGold: number;
}

describe('@bame/core/patterns configureModules & compileCatalog', () => {
	it('sorts modules topologically by dependencies and resolves module settings', () => {
		const fleetSettings = defineSettings({
			shipsPerPlayer: {
				...numberField({ min: 1, max: 20 }),
				default: 15,
				label: 'Ships per player',
				scope: 'setup',
			},
		});

		const baseMod: CatalogModule<TestRegistries, TestRules> = {
			id: 'coastal',
			name: 'Coastal',
		};
		const fleetMod: CatalogModule<TestRegistries, TestRules> = {
			id: 'fleets',
			dependencies: ['coastal'],
			settings: fleetSettings,
			configure: (options) => ({
				contributions: {
					units: [{ id: 'warship', strength: Number(options.shipsPerPlayer) }],
				},
			}),
		};

		const result = configureModules([fleetMod, baseMod], {
			modules: ['fleets'],
			moduleOptions: { fleets: { shipsPerPlayer: 12 } },
		});

		expect(result.modules.map((m) => m.id)).toEqual(['coastal', 'fleets']);
		expect(result.configuration).toEqual({
			modules: ['coastal', 'fleets'],
			moduleOptions: { fleets: { shipsPerPlayer: 12 } },
		});
		expect(result.modules[1].contributions?.units).toEqual([
			{ id: 'warship', strength: 12 },
		]);
	});

	it('rejects cycles, unknown modules, incompatible modules, and invalid settings', () => {
		const modA: CatalogModule<TestRegistries, TestRules> = {
			id: 'mod-a',
			dependencies: ['mod-b'],
			incompatibleWith: ['mod-c'],
		};
		const modB: CatalogModule<TestRegistries, TestRules> = {
			id: 'mod-b',
			dependencies: ['mod-a'],
		};
		const modC: CatalogModule<TestRegistries, TestRules> = {
			id: 'mod-c',
		};
		const modD: CatalogModule<TestRegistries, TestRules> = {
			id: 'mod-d',
			settings: defineSettings({
				enabled: { ...booleanField(), default: true, label: 'Enabled' },
			}),
		};

		expect(() =>
			configureModules([modA, modB], { modules: ['mod-a'] }),
		).toThrow(/cycle/i);
		expect(() => configureModules([modC], { modules: ['missing'] })).toThrow(
			BameError,
		);
		expect(() =>
			configureModules([{ ...modA, dependencies: [] }, modC], {
				modules: ['mod-a', 'mod-c'],
			}),
		).toThrow(/Incompatible modules/);
		expect(() =>
			configureModules([modC, modD], {
				modules: ['mod-c'],
				moduleOptions: { 'mod-d': { enabled: false } },
			}),
		).toThrow(/inactive module/i);
		expect(() =>
			configureModules([modC], {
				modules: ['mod-c'],
				moduleOptions: { 'mod-c': { anything: 1 } },
			}),
		).toThrow(/No settings/);
		expect(() =>
			configureModules([modD], {
				modules: ['mod-d'],
				moduleOptions: { 'mod-d': { unknown: true } },
			}),
		).toThrow(/Unknown setting/);
	});

	it('compiles registries, additions, removals, patches, overrides, messages, and freezes output', () => {
		const rulesSettings = defineSettings({
			victoryPoints: {
				...numberField({ min: 1 }),
				default: 10,
				label: 'Victory points',
				scope: 'live',
			},
			startingGold: {
				...numberField({ min: 0 }),
				default: 3,
				label: 'Starting gold',
				scope: 'setup',
			},
		});

		const baseExpansion: CatalogModule<TestRegistries, TestRules, string> = {
			id: 'seafarers',
			defaults: { victoryPoints: 12 },
			scenario: 'islands',
			contributions: {
				cards: [{ id: 'navigator', cost: 2 }],
				units: [{ id: 'galley', strength: 2 }],
			},
			overrides: {
				cards: { knight: { cost: 4 } },
			},
			messages: { title: 'Seafarers' },
			hooks: 'seafarers-hook',
		};

		const subExpansion: CatalogModule<TestRegistries, TestRules, string> = {
			id: 'pirates',
			dependencies: ['seafarers'],
			defaults: { victoryPoints: 14 }, // Allowed because pirates depends on seafarers
			scenario: 'pirate-cove',
			remove: { units: ['militia'] },
			patches: [{ kind: 'units', definition: { id: 'galley', strength: 5 } }],
			messages: { title: 'Pirates' },
			hooks: 'pirates-hook',
		};

		const catalog = compileCatalog<TestRegistries, TestRules, string>({
			base: {
				registries: {
					cards: [
						{ id: 'knight', cost: 3 },
						{ id: 'road-building', cost: 2 },
					],
					units: [{ id: 'militia', strength: 1 }],
				},
				defaults: { victoryPoints: 10, startingGold: 3 },
				rulesSettings,
				scenario: 'classic',
				hooks: ['base-hook'],
				messages: { base: { ok: 'OK' } },
			},
			modules: [subExpansion, baseExpansion],
			config: {
				modules: ['pirates'],
				overrides: {
					cards: { navigator: { cost: 1 } },
				},
			},
		});

		expect(catalog.defaults).toEqual({ victoryPoints: 14, startingGold: 3 });
		expect(catalog.scenario).toBe('pirate-cove');
		expect(catalog.hooks).toEqual([
			'base-hook',
			'seafarers-hook',
			'pirates-hook',
		]);
		expect(catalog.registries.cards.knight.cost).toBe(4);
		expect(catalog.registries.cards.navigator.cost).toBe(1);
		expect(catalog.registries.units.militia).toBeUndefined();
		expect(catalog.registries.units.galley).toEqual({
			id: 'galley',
			strength: 5,
		});
		expect(catalog.messages).toEqual({
			base: { ok: 'OK' },
			seafarers: { title: 'Seafarers' },
			pirates: { title: 'Pirates' },
		});
		expect(Object.isFrozen(catalog)).toBe(true);
		expect(Object.isFrozen(catalog.registries.cards.navigator)).toBe(true);
	});

	it('detects conflicting defaults, conflicting overrides/patches, and reserved message namespaces', () => {
		const mod1: CatalogModule<TestRegistries, TestRules> = {
			id: 'alpha',
			defaults: { victoryPoints: 12 },
			overrides: { cards: { knight: { cost: 5 } } },
		};
		const mod2: CatalogModule<TestRegistries, TestRules> = {
			id: 'beta',
			defaults: { victoryPoints: 15 },
		};
		const mod2Override: CatalogModule<TestRegistries, TestRules> = {
			id: 'beta',
			patches: [{ kind: 'cards', definition: { id: 'knight', cost: 6 } }],
		};

		expect(() =>
			compileCatalog({
				base: {
					registries: { cards: [{ id: 'knight', cost: 3 }], units: [] },
					defaults: { victoryPoints: 10, startingGold: 0 },
				},
				modules: [mod1, mod2],
			}),
		).toThrow(/Conflicting defaults: victoryPoints/);

		expect(() =>
			compileCatalog({
				base: {
					registries: { cards: [{ id: 'knight', cost: 3 }], units: [] },
				},
				modules: [{ id: 'alpha', overrides: mod1.overrides }, mod2Override],
			}),
		).toThrow(/Conflicting definition changes|Conflicting or unknown patch/);

		expect(() =>
			compileCatalog({
				base: {
					registries: { cards: [], units: [] },
				},
				modules: [{ id: 'engine', messages: { x: 'nope' } }],
			}),
		).toThrow(/Reserved message namespace/);
	});
});
