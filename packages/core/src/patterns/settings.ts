import type { ErrorDetails } from '../engine/errors.js';
import { omitUndefined } from '../store/json.js';
import type { Text } from './messages.js';
import type {
	InferSchemaInput,
	InferSchemaOutput,
	StandardSchema,
	StandardSchemaIssue,
	StandardSchemaResult,
} from './schema.js';
import {
	createStandardSchema,
	isValidIdentifier,
	parseSchema,
	safeParseSchema,
} from './schema.js';

export type SettingScope = 'setup' | 'live';

export type SettingValue =
	| string
	| number
	| boolean
	| null
	| SettingValue[]
	| {
			[key: string]: SettingValue;
	  };

export type SettingFieldType =
	| 'number'
	| 'boolean'
	| 'text'
	| 'choice'
	| 'list'
	| 'target'
	| (string & {});

export type SettingUnit = 'percent' | 'multiplier' | (string & {});

export interface SettingVisibilityRule {
	setting: string;
	equals: SettingValue;
}

export interface SettingFieldMetadata {
	label: Text;
	description?: Text;
	hidden?: boolean;
	/** `'setup'` settings are fixed when a match starts; `'live'` settings may update mid-match. */
	scope: SettingScope;
	type: SettingFieldType;
	min?: number;
	max?: number;
	integer?: boolean;
	readOnly?: boolean;
	group?: Text;
	order?: number;
	step?: number;
	unit?: SettingUnit;
	visibleWhen?: SettingVisibilityRule;
	advanced?: boolean;
	options?: readonly string[];
	optionLabels?: Record<string, Text>;
	optionDescriptions?: Record<string, Text>;
	/** Game-defined board target kind for `type: 'target'` fields (e.g. `'territory'`, `'hex'`). */
	target?: string;
	/** `type: 'target'` fields: the value is a list of target IDs. */
	multiple?: boolean;
	meta?: Record<string, unknown>;
}

export type SettingInput<TSchema extends StandardSchema = StandardSchema> =
	Omit<SettingFieldMetadata, 'scope'> & {
		scope?: SettingScope;
		default: InferSchemaOutput<TSchema>;
		schema: TSchema;
	};

/** Declare a setting once: its default, validation schema, scope, and UI metadata. */
export function setting<TDef extends SettingInput<StandardSchema>>(
	definition: TDef,
): TDef {
	return definition;
}

export interface NumberFieldOptions {
	min?: number;
	max?: number;
	integer?: boolean;
	step?: number;
	unit?: SettingUnit;
}

/** Build a numeric field with synchronized schema bounds and UI metadata. */
/** Issue for `n` outside `[min, max]` (either bound optional). */
function boundsIssue(
	n: number,
	min: number | undefined,
	max: number | undefined,
	label: string,
): { issues: StandardSchemaIssue[] } | undefined {
	if (min !== undefined && n < min)
		return { issues: [{ message: `Expected ${label} >= ${min}` }] };
	if (max !== undefined && n > max)
		return { issues: [{ message: `Expected ${label} <= ${max}` }] };
	return undefined;
}

/** Prefix nested issues with the parent's path segment. */
const nestIssues = (
	issues: readonly StandardSchemaIssue[],
	segment: PropertyKey,
): StandardSchemaIssue[] =>
	issues.map((issue) => ({
		message: issue.message,
		path: [segment, ...(issue.path ?? [])],
	}));

export function numberField({
	min = 0,
	max,
	integer = true,
	step,
	unit,
}: NumberFieldOptions = {}) {
	const resolvedStep = step ?? (integer ? 1 : undefined);
	const schema = createStandardSchema<number, number>((value) => {
		if (typeof value !== 'number' || !Number.isFinite(value)) {
			return { issues: [{ message: 'Expected a finite number' }] };
		}
		if (integer && !Number.isSafeInteger(value)) {
			return { issues: [{ message: 'Expected a safe integer' }] };
		}
		return boundsIssue(value, min, max, 'value') ?? { value };
	});

	return {
		type: 'number' as const,
		...omitUndefined({ min, max }),
		integer,
		...omitUndefined({ step: resolvedStep, unit }),
		schema,
	};
}

/** Build a boolean setting field with a zero-dependency Standard Schema. */
export function booleanField() {
	const schema = createStandardSchema<boolean, boolean>((value) =>
		typeof value === 'boolean'
			? { value }
			: { issues: [{ message: 'Expected a boolean' }] },
	);
	return {
		type: 'boolean' as const,
		schema,
	};
}

export interface TextFieldOptions {
	minLength?: number;
	maxLength?: number;
	pattern?: RegExp;
}

/** Build a string setting field with optional length/pattern validation. */
export function textField({
	minLength = 0,
	maxLength,
	pattern,
}: TextFieldOptions = {}) {
	const schema = createStandardSchema<string, string>((value) => {
		if (typeof value !== 'string') {
			return { issues: [{ message: 'Expected a string' }] };
		}
		const lengthIssue = boundsIssue(
			value.length,
			minLength,
			maxLength,
			'length',
		);
		if (lengthIssue) return lengthIssue;
		if (pattern && !pattern.test(value)) {
			return { issues: [{ message: 'Value does not match required pattern' }] };
		}
		return { value };
	});
	return {
		type: 'text' as const,
		schema,
	};
}

export interface ChoiceFieldOptions<TOption extends string = string> {
	options: readonly TOption[];
	optionLabels?: Record<string, Text>;
	optionDescriptions?: Record<string, Text>;
}

/** Build an enumerated choice field sharing its `options` list with schema validation. */
export function choiceField<const TOption extends string>({
	options,
	optionLabels,
	optionDescriptions,
}: ChoiceFieldOptions<TOption>) {
	const allowed = new Set<string>(options);
	const schema = createStandardSchema<TOption, TOption>((value) => {
		if (typeof value !== 'string' || !allowed.has(value)) {
			return {
				issues: [{ message: `Expected one of: ${options.join(', ')}` }],
			};
		}
		return { value: value as TOption };
	});
	return {
		type: 'choice' as const,
		options: [...options] as TOption[],
		...(optionLabels ? { optionLabels } : {}),
		...(optionDescriptions ? { optionDescriptions } : {}),
		schema,
	};
}

export interface ListFieldOptions<
	TSchema extends StandardSchema = StandardSchema,
> {
	itemSchema?: TSchema;
	minLength?: number;
	maxLength?: number;
	unique?: boolean;
}

/** Build a list setting field with optional item schema, bounds, and uniqueness checks. */
export function listField<
	TSchema extends StandardSchema = StandardSchema<string, string>,
>({
	itemSchema,
	minLength = 0,
	maxLength,
	unique = false,
}: ListFieldOptions<TSchema> = {}) {
	type TInput = InferSchemaInput<TSchema>;
	type TOutput = InferSchemaOutput<TSchema>;
	const schema = createStandardSchema<TInput[], TOutput[]>((value) => {
		if (!Array.isArray(value)) {
			return { issues: [{ message: 'Expected an array' }] };
		}
		const lengthIssue = boundsIssue(
			value.length,
			minLength,
			maxLength,
			'item count',
		);
		if (lengthIssue) return lengthIssue;
		const output: TOutput[] = [];
		const issues: StandardSchemaIssue[] = [];
		for (let i = 0; i < value.length; i++) {
			const item = value[i];
			if (itemSchema) {
				const parsed = safeParseSchema(itemSchema, item);
				if (parsed.issues) {
					issues.push(...nestIssues(parsed.issues, i));
					continue;
				}
				output.push(parsed.value as TOutput);
			} else {
				output.push(item as TOutput);
			}
		}
		if (issues.length > 0) return { issues };
		if (unique) {
			const seen = new Set<string>();
			for (let i = 0; i < output.length; i++) {
				const key = JSON.stringify(output[i]);
				if (seen.has(key)) {
					return {
						issues: [{ message: 'Duplicate list entry', path: [i] }],
					};
				}
				seen.add(key);
			}
		}
		return { value: output };
	});
	return {
		type: 'list' as const,
		schema,
	};
}

export interface TargetFieldOptions {
	/** Accept a non-empty list of distinct target IDs instead of a single ID. */
	multiple?: boolean;
	/** With `multiple`: also accept an empty list. */
	allowEmpty?: boolean;
}

/**
 * Build a board-target field: the value is a target ID string (or a list with
 * `multiple`). `kind` is game-defined (`'territory'`, `'hex'`, `'space'`, ...)
 * and never interpreted by bame; UIs use it to offer board picking.
 */
export function targetField(kind: string): {
	type: 'target';
	target: string;
	schema: StandardSchema<string, string>;
};
export function targetField(
	kind: string,
	options: TargetFieldOptions & { multiple: true },
): {
	type: 'target';
	target: string;
	multiple: true;
	schema: StandardSchema<string[], string[]>;
};
export function targetField(
	kind: string,
	options?: TargetFieldOptions,
): {
	type: 'target';
	target: string;
	multiple?: boolean;
	schema: StandardSchema<string | string[], string | string[]>;
};
export function targetField(kind: string, options: TargetFieldOptions = {}) {
	if (!isValidIdentifier(kind))
		throw new Error(`Invalid target kind: ${String(kind)}`);
	const isId = (value: unknown): value is string =>
		isValidIdentifier(value) && value.trim() === value;
	if (!options.multiple) {
		return {
			type: 'target' as const,
			target: kind,
			schema: createStandardSchema<string, string>((value) =>
				isId(value)
					? { value }
					: { issues: [{ message: `Expected a ${kind} id` }] },
			),
		};
	}
	return {
		type: 'target' as const,
		target: kind,
		multiple: true as const,
		schema: createStandardSchema<string[], string[]>((value) => {
			if (!Array.isArray(value) || (value.length === 0 && !options.allowEmpty))
				return { issues: [{ message: `Expected a list of ${kind} ids` }] };
			for (let i = 0; i < value.length; i++)
				if (!isId(value[i]))
					return {
						issues: [{ message: `Expected a ${kind} id`, path: [i] }],
					};
			if (new Set(value).size !== value.length)
				return { issues: [{ message: 'Duplicate list entry' }] };
			return { value: [...value] };
		}),
	};
}

export type SettingValues<T extends Record<string, SettingInput>> = {
	[K in keyof T]: InferSchemaOutput<T[K]['schema']>;
};

export type SettingInputs<T extends Record<string, SettingInput>> = {
	[K in keyof T]: InferSchemaInput<T[K]['schema']>;
};

export type SettingField<TDef extends SettingInput = SettingInput> = Omit<
	TDef,
	'default' | 'schema' | 'scope'
> & {
	scope: SettingScope;
};

export interface SettingsBundle<
	TValues extends Record<string, unknown> = Record<string, unknown>,
	TInputs extends Record<string, unknown> = TValues,
> {
	readonly defaults: Partial<TValues>;
	readonly fields: Record<string, SettingFieldMetadata>;
	readonly entries: Record<string, StandardSchema>;
	readonly schema: StandardSchema<TInputs, TValues>;
	readonly partialSchema: StandardSchema<Partial<TInputs>, Partial<TValues>>;
	parse(input: unknown): TValues;
	safeParse(input: unknown): StandardSchemaResult<TValues>;
	parsePartial(input: unknown): Partial<TValues>;
	safeParsePartial(input: unknown): StandardSchemaResult<Partial<TValues>>;
	resolve(input?: Partial<TInputs> | Record<string, unknown>): TValues;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Declare a game or module's settings in one place, uniting defaults,
 * Standard Schema (Valibot, Zod, or built-in) validation, `'setup' | 'live'` scope,
 * and UI field metadata.
 */
export function defineSettings<const T extends Record<string, SettingInput>>(
	definitions: T,
) {
	const defaults: Record<string, unknown> = {};
	const fields: Record<string, SettingFieldMetadata> = {};
	const entries: Record<string, StandardSchema> = {};

	for (const [id, definition] of Object.entries(definitions)) {
		if (!isValidIdentifier(id)) {
			throw new Error(`Invalid setting identifier: ${id}`);
		}
		const { default: value, schema, scope = 'setup', ...rest } = definition;
		if (value !== undefined) {
			defaults[id] = parseSchema(schema, value, 'INVALID_CONFIG');
		}
		fields[id] = {
			...rest,
			scope,
		};
		entries[id] = schema;
	}

	function validateObject(
		input: unknown,
		partial: boolean,
	): StandardSchemaResult<Record<string, unknown>> {
		if (!isPlainRecord(input)) {
			return { issues: [{ message: 'Expected a settings object' }] };
		}
		const issues: StandardSchemaIssue[] = [];
		for (const key of Object.keys(input)) {
			if (!Object.hasOwn(entries, key)) {
				issues.push({
					message: `Unexpected setting: ${key}`,
					path: [key],
				});
			}
		}
		if (issues.length > 0) return { issues };

		const output: Record<string, unknown> = {};
		for (const [key, fieldSchema] of Object.entries(entries)) {
			const hasKey = Object.hasOwn(input, key);
			const rawValue = hasKey ? input[key] : undefined;
			if (partial && (!hasKey || rawValue === undefined)) {
				continue;
			}
			const parsed = safeParseSchema(fieldSchema, rawValue);
			if (parsed.issues) {
				issues.push(...nestIssues(parsed.issues, key));
				continue;
			}
			if (hasKey || parsed.value !== undefined) {
				output[key] = parsed.value;
			}
		}
		if (issues.length > 0) return { issues };
		return { value: output };
	}

	const schema = createStandardSchema<SettingInputs<T>, SettingValues<T>>(
		(input) =>
			validateObject(input, false) as StandardSchemaResult<SettingValues<T>>,
	);
	const partialSchema = createStandardSchema<
		Partial<SettingInputs<T>>,
		Partial<SettingValues<T>>
	>(
		(input) =>
			validateObject(input, true) as StandardSchemaResult<
				Partial<SettingValues<T>>
			>,
	);

	return {
		defaults: defaults as Partial<SettingValues<T>>,
		fields: fields as { [K in keyof T]: SettingField<T[K]> },
		entries: entries as { [K in keyof T]: T[K]['schema'] },
		schema,
		partialSchema,
		parse(input: unknown): SettingValues<T> {
			return parseSchema(schema, input, 'INVALID_CONFIG');
		},
		safeParse(input: unknown): StandardSchemaResult<SettingValues<T>> {
			return safeParseSchema(schema, input);
		},
		parsePartial(input: unknown): Partial<SettingValues<T>> {
			return parseSchema(partialSchema, input, 'INVALID_CONFIG');
		},
		safeParsePartial(
			input: unknown,
		): StandardSchemaResult<Partial<SettingValues<T>>> {
			return safeParseSchema(partialSchema, input);
		},
		resolve(
			input?: Partial<SettingInputs<T>> | Record<string, unknown>,
		): SettingValues<T> {
			const merged: Record<string, unknown> = { ...defaults };
			if (input) {
				if (!isPlainRecord(input)) {
					return parseSchema(schema, input, 'INVALID_CONFIG');
				}
				for (const [key, value] of Object.entries(input)) {
					if (value !== undefined || !Object.hasOwn(merged, key)) {
						merged[key] = value;
					}
				}
			}
			return parseSchema(schema, merged, 'INVALID_CONFIG');
		},
	} satisfies SettingsBundle<SettingValues<T>, SettingInputs<T>>;
}

export interface SettingNote {
	description?: Text;
	readOnly?: boolean;
	hidden?: boolean;
}

export type DescribedSettingField = SettingFieldMetadata & {
	value: unknown;
};

export interface DescribedSettingsInput {
	readonly defaults: Record<string, unknown>;
	readonly fields: Record<string, SettingFieldMetadata>;
	resolve(input?: Record<string, unknown>): Record<string, unknown>;
}

export interface DescribedModuleInput {
	id: string;
	name?: Text;
	description?: Text;
	settings?: {
		readonly defaults: Record<string, unknown>;
		readonly fields: Record<string, SettingFieldMetadata>;
	};
}

export interface DescribedModuleConfiguration {
	id: string;
	name?: Text;
	description?: Text;
	fields: Record<string, DescribedSettingField>;
	values: Record<string, unknown>;
}

export interface DescribeConfigurationOptions<
	TSettings extends DescribedSettingsInput = DescribedSettingsInput,
	TModule extends DescribedModuleInput = DescribedModuleInput,
> {
	settings?: TSettings;
	values?: Record<string, unknown>;
	notes?: Record<string, SettingNote>;
	includeHidden?: boolean;
	modules?: readonly TModule[];
	moduleValues?: Record<string, Record<string, unknown>>;
}

export interface DescribedConfiguration {
	settings: Record<string, DescribedSettingField>;
	modules: DescribedModuleConfiguration[];
}

function describeFields(
	fields: Record<string, SettingFieldMetadata>,
	resolvedValues: Record<string, unknown>,
	notes: Record<string, SettingNote> = {},
	includeHidden = false,
): Record<string, DescribedSettingField> {
	const described: Record<string, DescribedSettingField> = {};
	for (const [id, field] of Object.entries(fields)) {
		const note = Object.hasOwn(notes, id) ? notes[id] : undefined;
		const isHidden = note?.hidden ?? field.hidden ?? false;
		if (isHidden && !includeHidden) continue;
		described[id] = {
			...field,
			...(note?.description !== undefined
				? { description: note.description }
				: {}),
			...omitUndefined({ readOnly: note?.readOnly }),
			value: Object.hasOwn(resolvedValues, id)
				? (resolvedValues[id] ?? null)
				: null,
		};
	}
	return described;
}

/**
 * Produce JSON-serializable UI field metadata + current resolved values for
 * top-level settings and active modules, hiding internal fields unless requested.
 */
export function describeConfiguration(
	options: DescribeConfigurationOptions,
): DescribedConfiguration {
	const resolvedSettings = options.settings
		? options.settings.resolve(options.values)
		: { ...(options.values ?? {}) };
	const describedSettings = options.settings
		? describeFields(
				options.settings.fields,
				resolvedSettings,
				options.notes,
				options.includeHidden,
			)
		: {};

	const modules: DescribedModuleConfiguration[] = (options.modules ?? []).map(
		(module) => {
			const values: Record<string, unknown> = {
				...(module.settings?.defaults ?? {}),
				...(options.moduleValues?.[module.id] ?? {}),
			};
			const fields = module.settings
				? describeFields(
						module.settings.fields,
						values,
						undefined,
						options.includeHidden,
					)
				: {};
			return {
				id: module.id,
				...omitUndefined({
					name: module.name,
					description: module.description,
				}),
				fields,
				values,
			};
		},
	);

	return {
		settings: describedSettings,
		modules,
	};
}

export type ApplyLiveSettingsResult<TValues> =
	| { ok: true; value: TValues }
	| { ok: false; error: ErrorDetails & { message?: string } };

/**
 * Validate a mid-match settings patch and merge it onto `current`, atomically:
 * unknown keys and invalid values reject the whole patch (`INVALID_CONFIG`);
 * changing a field that is not `scope: 'live'` rejects it with
 * `SETTING_REQUIRES_NEW_MATCH` (re-sending an unchanged setup value is allowed).
 */
export function applyLiveSettings<
	TValues extends Record<string, unknown>,
	TInputs extends Record<string, unknown>,
>(
	bundle: SettingsBundle<TValues, TInputs>,
	current: TValues,
	patch: unknown,
): ApplyLiveSettingsResult<TValues> {
	const parsed = bundle.safeParsePartial(patch);
	if (parsed.issues) {
		const first = parsed.issues[0];
		return {
			ok: false,
			error: {
				code: 'INVALID_CONFIG',
				message: first?.message ?? 'Invalid settings',
				params: {
					issues: parsed.issues.map((issue) => {
						const code =
							'code' in issue &&
							typeof (issue as { code?: unknown }).code === 'string'
								? (issue as { code: string }).code
								: undefined;
						const issueParams =
							'params' in issue &&
							isPlainRecord((issue as { params?: unknown }).params)
								? (issue as { params: Record<string, unknown> }).params
								: undefined;
						return {
							message: issue.message,
							...(code ? { code } : {}),
							...(issueParams ? { params: issueParams } : {}),
							...(issue.path
								? {
										path: issue.path.map((segment) =>
											typeof segment === 'object' &&
											segment !== null &&
											'key' in segment
												? String(segment.key)
												: String(segment),
										),
									}
								: {}),
						};
					}),
				},
			},
		};
	}
	const changes = parsed.value as Record<string, unknown>;
	for (const [key, value] of Object.entries(changes)) {
		if (bundle.fields[key]?.scope === 'live') continue;
		if (JSON.stringify(value) === JSON.stringify(current[key])) continue;
		return {
			ok: false,
			error: {
				code: 'SETTING_REQUIRES_NEW_MATCH',
				message: `Setting requires a new match: ${key}`,
				params: { key },
			},
		};
	}
	return { ok: true, value: { ...current, ...changes } };
}
