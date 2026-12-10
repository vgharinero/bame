import { BameError } from '../engine/errors.js';
import { omitUndefined } from '../store/json.js';
import type { MessageCatalogDictionary, Text } from './messages.js';
import type { StandardSchema, StandardSchemaResult } from './schema.js';
import { isValidIdentifier, safeParseSchema } from './schema.js';
import type { SettingFieldMetadata, SettingsBundle } from './settings.js';

export interface ModuleSelectionConfig {
	modules?: readonly string[];
	moduleOptions?: Record<string, Record<string, unknown>>;
}

export interface ModuleSettingsLike {
	readonly defaults: Record<string, unknown>;
	readonly fields: Record<string, SettingFieldMetadata>;
	readonly schema?: StandardSchema;
	safeParse?: (input: unknown) => StandardSchemaResult<Record<string, unknown>>;
}

export interface ConfigurableModule<
	TContext = Record<string, unknown>,
	TSettings extends Record<string, unknown> = Record<string, unknown>,
> {
	id: string;
	name?: Text;
	description?: Text;
	dependencies?: readonly string[];
	incompatibleWith?: readonly string[];
	settings?: ModuleSettingsLike;
	configure?: (settings: TSettings, context: TContext) => object | undefined;
}

export interface ConfiguredModulesResult<TModule extends { id: string }> {
	modules: TModule[];
	configuration: {
		modules: string[];
		moduleOptions: Record<string, Record<string, unknown>>;
	};
}

function configError(
	issue: string,
	params: Record<string, unknown>,
	message: string,
): BameError {
	return new BameError({
		code: 'INVALID_CONFIG',
		message,
		params: { ...params, issue },
	});
}

function mergeConfiguredModule<TModule extends { id: string }>(
	mod: TModule,
	configured: object,
	settings?: ModuleSettingsLike,
): TModule {
	const baseContributions = (mod as { contributions?: Record<string, unknown> })
		.contributions;
	const nextContributions = (
		configured as { contributions?: Record<string, unknown> }
	).contributions;
	const mergedContributions =
		baseContributions && nextContributions
			? { ...baseContributions, ...nextContributions }
			: (nextContributions ?? baseContributions);
	return {
		...mod,
		...configured,
		...omitUndefined({ contributions: mergedContributions }),
		id: mod.id,
		...omitUndefined({ settings }),
	} as TModule;
}

/**
 * Resolve selected modules in deterministic topological dependency order,
 * checking dependency cycles, incompatibilities, and module settings schemas.
 */
export function configureModules<
	TModule extends ConfigurableModule<TContext, TSettings>,
	TContext = Record<string, unknown>,
	TSettings extends Record<string, unknown> = Record<string, unknown>,
>(
	available: readonly TModule[],
	input: ModuleSelectionConfig = {},
	context: TContext = {} as TContext,
): ConfiguredModulesResult<TModule> {
	const byId = new Map<string, TModule>();
	for (const mod of available) {
		if (!isValidIdentifier(mod.id)) {
			throw new Error(`Invalid module identifier: ${mod.id}`);
		}
		if (byId.has(mod.id)) {
			throw new Error(`Duplicate module: ${mod.id}`);
		}
		byId.set(mod.id, mod);
	}

	const selected = new Set<string>();
	const visiting = new Set<string>();
	const ordered: TModule[] = [];

	function add(id: string) {
		if (selected.has(id)) return;
		if (visiting.has(id)) {
			throw new Error(`Module dependency cycle: ${id}`);
		}
		const mod = isValidIdentifier(id) ? byId.get(id) : undefined;
		if (!mod) {
			throw configError(
				'configuration.unknownModule',
				{ id },
				`Unknown module: ${id}`,
			);
		}
		visiting.add(id);
		for (const dep of [...(mod.dependencies ?? [])].sort()) {
			add(dep);
		}
		visiting.delete(id);
		selected.add(id);
		ordered.push(mod);
	}

	const requestedIds = input.modules ?? available.map((mod) => mod.id);
	for (const id of requestedIds) {
		add(id);
	}

	for (const id of Object.keys(input.moduleOptions ?? {})) {
		if (!selected.has(id)) {
			throw configError(
				'configuration.inactiveModule',
				{ id },
				`Settings for inactive module: ${id}`,
			);
		}
	}

	const resolvedOptions: Record<string, Record<string, unknown>> = {};
	const modules = ordered.map((mod) => {
		for (const other of mod.incompatibleWith ?? []) {
			if (selected.has(other)) {
				throw configError(
					'configuration.incompatibleModules',
					{ module: mod.id, other },
					`Incompatible modules: ${mod.id}, ${other}`,
				);
			}
		}

		const inputOptions = input.moduleOptions?.[mod.id];
		if (!mod.settings) {
			if (inputOptions && Object.keys(inputOptions).length > 0) {
				throw configError(
					'configuration.noSettings',
					{ id: mod.id },
					`No settings: ${mod.id}`,
				);
			}
			const configured = mod.configure?.({} as TSettings, context);
			if (!configured) return mod;
			return mergeConfiguredModule(mod, configured);
		}

		for (const key of Object.keys(mod.settings.defaults)) {
			if (!Object.hasOwn(mod.settings.fields, key)) {
				throw new Error(`Missing setting metadata: ${mod.id}.${key}`);
			}
		}
		for (const key of Object.keys(inputOptions ?? {})) {
			if (!Object.hasOwn(mod.settings.fields, key)) {
				throw configError(
					'configuration.unknownSetting',
					{ id: `${mod.id}.${key}` },
					`Unknown setting: ${mod.id}.${key}`,
				);
			}
		}

		const merged: Record<string, unknown> = { ...mod.settings.defaults };
		for (const [key, value] of Object.entries(inputOptions ?? {})) {
			if (value !== undefined || !Object.hasOwn(merged, key)) {
				merged[key] = value;
			}
		}
		const parsed = mod.settings.safeParse
			? mod.settings.safeParse(merged)
			: mod.settings.schema
				? safeParseSchema(mod.settings.schema, merged)
				: ({ value: merged } satisfies StandardSchemaResult<
						Record<string, unknown>
					>);
		if (parsed.issues) {
			const issueMessage = parsed.issues[0]?.message ?? 'Invalid setting';
			throw configError(
				'configuration.invalidSetting',
				{ id: mod.id },
				`Invalid settings for module ${mod.id}: ${issueMessage}`,
			);
		}

		resolvedOptions[mod.id] = parsed.value as Record<string, unknown>;
		const configured = mod.configure?.(parsed.value as TSettings, context);
		if (!configured) return mod;
		return mergeConfiguredModule(mod, configured, mod.settings);
	});

	return {
		modules,
		configuration: {
			modules: modules.map((mod) => mod.id),
			moduleOptions: resolvedOptions,
		},
	};
}

export interface CatalogItem {
	id: string;
}

export type CatalogRegistryInput<TItem extends CatalogItem> =
	| readonly TItem[]
	| Readonly<Record<string, TItem>>;

export type CatalogRegistriesInput<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
> = {
	[K in keyof TRegistries]: CatalogRegistryInput<
		TRegistries[K][keyof TRegistries[K] & string]
	>;
};

export type CatalogContributions<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
> = {
	[K in keyof TRegistries]?: readonly TRegistries[K][keyof TRegistries[K] &
		string][];
};

export type CatalogPatch<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
> = {
	[K in keyof TRegistries & string]: {
		kind: K;
		definition: TRegistries[K][keyof TRegistries[K] & string];
	};
}[keyof TRegistries & string];

export type CatalogOverrides<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
> = {
	[K in keyof TRegistries]?: Record<
		string,
		Partial<TRegistries[K][keyof TRegistries[K] & string]>
	>;
};

export type ModuleMessages = MessageCatalogDictionary;

export interface CatalogModule<
	TRegistries extends Record<string, Record<string, CatalogItem>> = Record<
		string,
		Record<string, CatalogItem>
	>,
	TRules extends Record<string, unknown> = Record<string, unknown>,
	THook = unknown,
	TContext = Record<string, unknown>,
	TSettings extends Record<string, unknown> = Record<string, unknown>,
> extends ConfigurableModule<TContext, TSettings> {
	configure?: (
		settings: TSettings,
		context: TContext,
	) =>
		| Partial<CatalogModule<TRegistries, TRules, THook, TContext, TSettings>>
		| undefined;
	contributions?: CatalogContributions<TRegistries>;
	remove?: Partial<Record<keyof TRegistries & string, readonly string[]>>;
	patches?: readonly CatalogPatch<TRegistries>[];
	overrides?: CatalogOverrides<TRegistries>;
	defaults?: Partial<TRules>;
	scenario?: string;
	messages?: ModuleMessages;
	hooks?: THook;
}

export interface CatalogConfigurationInput<
	TRegistries extends Record<string, Record<string, CatalogItem>> = Record<
		string,
		Record<string, CatalogItem>
	>,
> extends ModuleSelectionConfig {
	scenario?: string;
	overrides?: CatalogOverrides<TRegistries>;
}

export interface CompiledCatalog<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
	TRules extends Record<string, unknown> = Record<string, unknown>,
	THook = unknown,
	TModule extends { id: string } = CatalogModule<TRegistries, TRules, THook>,
> {
	registries: TRegistries;
	defaults: TRules;
	scenario?: string;
	modules: readonly TModule[];
	hooks: readonly THook[];
	messages: Record<string, ModuleMessages>;
	configuration: {
		modules: string[];
		moduleOptions: Record<string, Record<string, unknown>>;
		scenario?: string;
		overrides: CatalogOverrides<TRegistries>;
	};
}

export interface CompileCatalogSpec<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
	TRules extends Record<string, unknown> = Record<string, unknown>,
	THook = unknown,
	TContext = Record<string, unknown>,
	TSettings extends Record<string, unknown> = Record<string, unknown>,
	TModule extends CatalogModule<
		TRegistries,
		TRules,
		THook,
		TContext,
		TSettings
	> = CatalogModule<TRegistries, TRules, THook, TContext, TSettings>,
> {
	base: {
		registries: CatalogRegistriesInput<TRegistries>;
		defaults?: TRules;
		rulesSettings?: Pick<SettingsBundle<TRules>, 'safeParsePartial'>;
		scenario?: string;
		hooks?: readonly THook[];
		messages?: Record<string, ModuleMessages>;
		reservedNamespaces?: readonly string[];
	};
	modules?: readonly TModule[];
	config?: CatalogConfigurationInput<TRegistries>;
	context?: TContext;
	validateOverride?: (
		kind: keyof TRegistries & string,
		id: string,
		values: Record<string, unknown>,
	) => void;
	validate?: (
		catalog: CompiledCatalog<TRegistries, TRules, THook, TModule>,
	) => void;
	freeze?: boolean;
}

const DEFAULT_RESERVED_NAMESPACES = [
	'base',
	'common',
	'lobby',
	'match',
	'engine',
];

function deepFreeze<T>(value: T, visited = new WeakSet<object>()): T {
	if (value && typeof value === 'object') {
		if (visited.has(value)) return value;
		visited.add(value);
		if (!Object.isFrozen(value)) {
			Object.freeze(value);
		}
		for (const child of Object.values(value)) {
			deepFreeze(child, visited);
		}
	}
	return value;
}

function buildRegistry<TItem extends CatalogItem>(
	kind: string,
	input: CatalogRegistryInput<TItem>,
): Record<string, TItem> {
	const items = Array.isArray(input)
		? (input as readonly TItem[])
		: Object.values(input as Readonly<Record<string, TItem>>);
	const out: Record<string, TItem> = {};
	for (const item of items) addUnique(out, item, kind);
	return out;
}

/** Insert a copy of `item`, rejecting invalid or already-registered ids. */
function addUnique<TItem extends CatalogItem>(
	entries: Record<string, TItem>,
	item: TItem,
	kind: string,
): void {
	if (!isValidIdentifier(item.id) || Object.hasOwn(entries, item.id))
		throw new Error(`Duplicate or invalid ${kind}: ${item.id}`);
	entries[item.id] = { ...item };
}

function applyOverrides<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
>(
	registries: TRegistries,
	overrides: CatalogOverrides<TRegistries> | undefined,
	validateOverride?: CompileCatalogSpec<TRegistries>['validateOverride'],
) {
	if (!overrides) return;
	for (const kind of Object.keys(overrides) as (keyof TRegistries & string)[]) {
		if (!Object.hasOwn(registries, kind)) {
			throw configError(
				'configuration.unknownDefinition',
				{ kind, id: '' },
				`Unknown registry kind: ${kind}`,
			);
		}
		const targetRegistry = registries[kind];
		for (const [id, values] of Object.entries(overrides[kind] ?? {})) {
			if (!isValidIdentifier(id) || !Object.hasOwn(targetRegistry, id)) {
				throw configError(
					'configuration.unknownDefinition',
					{ kind, id },
					`Unknown ${kind} setting: ${id}`,
				);
			}
			if (values && typeof values === 'object') {
				validateOverride?.(kind, id, values as Record<string, unknown>);
				Object.assign(targetRegistry[id], values);
			}
		}
	}
}

/**
 * Compose base registries, defaults, hooks, and messages with selected modules
 * in topological order, enforcing conflict rules and applying configuration overrides.
 */
export function compileCatalog<
	TRegistries extends Record<string, Record<string, CatalogItem>>,
	TRules extends Record<string, unknown> = Record<string, unknown>,
	THook = unknown,
	TContext = Record<string, unknown>,
	TSettings extends Record<string, unknown> = Record<string, unknown>,
	TModule extends CatalogModule<
		TRegistries,
		TRules,
		THook,
		TContext,
		TSettings
	> = CatalogModule<TRegistries, TRules, THook, TContext, TSettings>,
>(
	spec: CompileCatalogSpec<
		TRegistries,
		TRules,
		THook,
		TContext,
		TSettings,
		TModule
	>,
): CompiledCatalog<TRegistries, TRules, THook, TModule> {
	const { modules, configuration } = configureModules<
		TModule,
		TContext,
		TSettings
	>(spec.modules ?? [], spec.config, spec.context);
	const byId = new Map(modules.map((mod) => [mod.id, mod]));

	const registries = {} as Record<string, Record<string, CatalogItem>>;
	for (const [kind, items] of Object.entries(spec.base.registries)) {
		registries[kind] = buildRegistry(
			kind,
			items as CatalogRegistryInput<CatalogItem>,
		);
	}
	const typedRegistries = registries as TRegistries;

	const defaults = { ...(spec.base.defaults ?? {}) } as TRules;
	const hooks: THook[] = [...(spec.base.hooks ?? [])];
	const messages: Record<string, ModuleMessages> = structuredClone(
		spec.base.messages ?? {},
	);
	const reservedNamespaces = new Set(
		spec.base.reservedNamespaces ?? DEFAULT_RESERVED_NAMESPACES,
	);
	let scenario = spec.base.scenario;

	const patches = new Set<string>();
	const assignedDefaults = new Map<string, string>();
	let scenarioOwner: string | undefined;

	function dependsOn(id: string, target: string): boolean {
		return (byId.get(id)?.dependencies ?? []).some(
			(dep) => dep === target || dependsOn(dep, target),
		);
	}

	for (const mod of modules) {
		if (mod.defaults) {
			if (spec.base.rulesSettings) {
				const parsed = spec.base.rulesSettings.safeParsePartial(mod.defaults);
				if (parsed.issues) {
					throw new Error(
						`Invalid defaults in module ${mod.id}: ${parsed.issues[0]?.message ?? 'Invalid value'}`,
					);
				}
			}
			for (const [key, value] of Object.entries(mod.defaults)) {
				const previous = assignedDefaults.get(key);
				if (
					previous &&
					!dependsOn(mod.id, previous) &&
					JSON.stringify(defaults[key]) !== JSON.stringify(value)
				) {
					throw new Error(`Conflicting defaults: ${key}`);
				}
				assignedDefaults.set(key, mod.id);
			}
			Object.assign(defaults, mod.defaults);
		}

		if (mod.scenario !== undefined) {
			if (
				scenarioOwner &&
				!dependsOn(mod.id, scenarioOwner) &&
				scenario !== mod.scenario
			) {
				throw new Error('Conflicting default scenarios');
			}
			scenario = mod.scenario;
			scenarioOwner = mod.id;
		}

		for (const kind of Object.keys(typedRegistries)) {
			const entries = registries[kind];
			const additions = mod.contributions?.[kind] ?? [];
			for (const definition of additions) addUnique(entries, definition, kind);
			for (const id of mod.remove?.[kind] ?? []) {
				if (!Object.hasOwn(entries, id)) {
					throw new Error(`Unknown removal: ${kind}:${id}`);
				}
				delete entries[id];
			}
		}

		for (const kind of Object.keys(mod.remove ?? {})) {
			if (!Object.hasOwn(typedRegistries, kind)) {
				throw new Error(`Unknown removal kind: ${kind}`);
			}
		}

		for (const patch of mod.patches ?? []) {
			if (!Object.hasOwn(typedRegistries, patch.kind)) {
				throw new Error(`Unknown patch kind: ${patch.kind}`);
			}
			const key = `${patch.kind}:${patch.definition.id}`;
			const entries = registries[patch.kind];
			if (patches.has(key) || !Object.hasOwn(entries, patch.definition.id)) {
				throw new Error(`Conflicting or unknown patch: ${key}`);
			}
			patches.add(key);
			entries[patch.definition.id] = { ...patch.definition };
		}

		for (const [kind, definitions] of Object.entries(mod.overrides ?? {})) {
			for (const id of Object.keys(definitions ?? {})) {
				const key = `${kind}:${id}`;
				if (patches.has(key)) {
					throw new Error(`Conflicting definition changes: ${key}`);
				}
				patches.add(key);
			}
		}
		applyOverrides(typedRegistries, mod.overrides);

		if (mod.messages) {
			if (reservedNamespaces.has(mod.id)) {
				throw new Error(`Reserved message namespace: ${mod.id}`);
			}
			messages[mod.id] = structuredClone(mod.messages);
		}

		if (mod.hooks !== undefined) {
			hooks.push(mod.hooks);
		}
	}

	applyOverrides(
		typedRegistries,
		spec.config?.overrides,
		spec.validateOverride,
	);

	const catalog: CompiledCatalog<TRegistries, TRules, THook, TModule> = {
		registries: typedRegistries,
		defaults,
		...omitUndefined({ scenario }),
		modules,
		hooks,
		messages,
		configuration: {
			...configuration,
			...(spec.config?.scenario !== undefined
				? { scenario: spec.config.scenario }
				: {}),
			overrides: spec.config?.overrides ?? {},
		},
	};

	spec.validate?.(catalog);
	return spec.freeze === false ? catalog : deepFreeze(catalog);
}
