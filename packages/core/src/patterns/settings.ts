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
		if (min !== undefined && value < min) {
			return { issues: [{ message: `Expected value >= ${min}` }] };
		}
		if (max !== undefined && value > max) {
			return { issues: [{ message: `Expected value <= ${max}` }] };
		}
		return { value };
	});

	return {
		type: 'number' as const,
		...(min === undefined ? {} : { min }),
		...(max === undefined ? {} : { max }),
		integer,
		...(resolvedStep === undefined ? {} : { step: resolvedStep }),
		...(unit === undefined ? {} : { unit }),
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
		if (value.length < minLength) {
			return {
				issues: [{ message: `Expected length >= ${minLength}` }],
			};
		}
		if (maxLength !== undefined && value.length > maxLength) {
			return {
				issues: [{ message: `Expected length <= ${maxLength}` }],
			};
		}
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
		if (value.length < minLength) {
			return {
				issues: [{ message: `Expected at least ${minLength} item(s)` }],
			};
		}
		if (maxLength !== undefined && value.length > maxLength) {
			return {
				issues: [{ message: `Expected at most ${maxLength} item(s)` }],
			};
		}
		const output: TOutput[] = [];
		const issues: StandardSchemaIssue[] = [];
		for (let i = 0; i < value.length; i++) {
			const item = value[i];
			if (itemSchema) {
				const parsed = safeParseSchema(itemSchema, item);
				if (parsed.issues) {
					for (const issue of parsed.issues) {
						issues.push({
							message: issue.message,
							path: [i, ...(issue.path ?? [])],
						});
					}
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
				for (const issue of parsed.issues) {
					issues.push({
						message: issue.message,
						path: [key, ...(issue.path ?? [])],
					});
				}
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
			...(note?.readOnly !== undefined ? { readOnly: note.readOnly } : {}),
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
				...(module.name !== undefined ? { name: module.name } : {}),
				...(module.description !== undefined
					? { description: module.description }
					: {}),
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
