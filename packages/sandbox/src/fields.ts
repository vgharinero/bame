import {
	type InferSchemaOutput,
	type SettingFieldMetadata,
	type StandardSchema,
	type StandardSchemaIssue,
	type StandardSchemaResult,
	safeParseSchema,
	type Text,
} from '@bame/core/patterns';
import type { SandboxActionView } from './define.js';

/** One allowed value of a field whose options depend on the match. */
export interface SandboxChoice {
	value: string;
	label: Text;
}

/** What field callbacks see: the caller's view and the panel's selected player. */
export interface SandboxFieldContext {
	/** Player the UI edits (its player picker); `null` when it has none. */
	subject: string | null;
}

/**
 * One payload field: a core field builder result (`numberField()`,
 * `choiceField()`, `targetField()`, ...) extended with a label and optionally
 * a default or `optional` flag. Validation and UI metadata come from one place.
 */
export type SandboxField = Partial<
	Omit<SettingFieldMetadata, 'label' | 'scope'>
> & {
	schema: StandardSchema;
	/** Player-facing name (required: UIs never fall back to the field key). */
	label: Text;
	/** Used when the field is missing from the payload (validated by `schema`). */
	default?: unknown;
	/** The field may be omitted (and has no default). */
	optional?: boolean;
	/**
	 * Allowed values for this match (e.g. its phases or cards), validated like
	 * a choice: a string must be one of them, a list may only hold them and a
	 * record (`type: 'counts'`) may only use them as keys. UIs render a select.
	 */
	// biome-ignore lint/suspicious/noExplicitAny: any game view
	choices?: (view: SandboxActionView<any>) => readonly SandboxChoice[];
	/** UI start value for this match (e.g. a player's current counts); never used to fill payloads. */
	initial?: (
		// biome-ignore lint/suspicious/noExplicitAny: any game view
		view: SandboxActionView<any>,
		context: SandboxFieldContext,
	) => unknown;
	/** `targetField('player')`: UIs fill it from their player picker instead of showing it. */
	subject?: boolean;
};

export type SandboxFields = Record<string, SandboxField>;

type FieldValue<F> = F extends { schema: infer S extends StandardSchema }
	? InferSchemaOutput<S>
	: never;
type IsOptional<F> = F extends { optional: true }
	? F extends { default: unknown }
		? false
		: true
	: false;
type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** Payload type of an action declared with core field builders or a Standard Schema. */
export type PayloadOf<T> = T extends StandardSchema
	? InferSchemaOutput<T>
	: T extends SandboxFields
		? Simplify<
				{
					[K in keyof T as IsOptional<T[K]> extends true
						? never
						: K]: FieldValue<T[K]>;
				} & {
					[K in keyof T as IsOptional<T[K]> extends true
						? K
						: never]?: FieldValue<T[K]>;
				}
			>
		: never;

/** Plain, JSON-serializable description of one field for UIs (no schema). */
export type SandboxFieldDescriptor = Omit<
	SandboxField,
	'schema' | 'label' | 'choices' | 'initial'
> & {
	key: string;
	label: Text;
	type: string;
	optional: boolean;
	/** Resolved `choices(view)` (only when described for a view). */
	choices?: SandboxChoice[];
	/** Resolved `initial(view, context)` (only when described for a view). */
	initial?: unknown;
};

export const isStandardSchema = (value: unknown): value is StandardSchema =>
	typeof value === 'object' &&
	value !== null &&
	'~standard' in value &&
	typeof (value as StandardSchema)['~standard']?.validate === 'function';

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const nest = (
	issues: readonly StandardSchemaIssue[],
	key: string,
): StandardSchemaIssue[] =>
	issues.map((issue) => ({
		message: issue.message,
		path: [key, ...(issue.path ?? [])],
	}));

/** Strictly validate a payload: unknown keys, missing required fields and invalid values fail. */
export function parsePayload(
	fields: SandboxFields | StandardSchema,
	payload: unknown,
): StandardSchemaResult<unknown> {
	if (isStandardSchema(fields)) return safeParseSchema(fields, payload);
	if (!isRecord(payload))
		return { issues: [{ message: 'Expected a payload object' }] };
	const issues: StandardSchemaIssue[] = [];
	for (const key of Object.keys(payload))
		if (!Object.hasOwn(fields, key))
			issues.push({ message: `Unexpected field: ${key}`, path: [key] });
	const value: Record<string, unknown> = {};
	for (const [key, field] of Object.entries(fields)) {
		let raw = Object.hasOwn(payload, key) ? payload[key] : undefined;
		if (raw === undefined) {
			if (Object.hasOwn(field, 'default')) raw = structuredClone(field.default);
			else if (field.optional) continue;
			else {
				issues.push({ message: 'Required', path: [key] });
				continue;
			}
		}
		const parsed = safeParseSchema(field.schema, raw);
		if (parsed.issues) issues.push(...nest(parsed.issues, key));
		else value[key] = parsed.value;
	}
	return issues.length > 0 ? { issues } : { value };
}

/**
 * Describe fields as plain data. With a
 * view, match-dependent `choices` and `initial` values are resolved too.
 */
export function describeFields(
	fields: SandboxFields | StandardSchema,
	// biome-ignore lint/suspicious/noExplicitAny: any game view
	view?: SandboxActionView<any>,
	context: SandboxFieldContext = { subject: view?.playerId ?? null },
): SandboxFieldDescriptor[] | null {
	if (isStandardSchema(fields)) return null;
	return Object.entries(fields).map(([key, field]) => {
		const {
			schema: _schema,
			label,
			optional,
			choices,
			initial,
			...rest
		} = field;
		const described: SandboxFieldDescriptor = {
			...structuredClone(rest),
			key,
			label,
			type: field.type ?? 'unknown',
			optional: Boolean(optional) && !Object.hasOwn(field, 'default'),
		};
		if (view && choices)
			described.choices = choices(view).map((choice) => ({ ...choice }));
		if (view && initial) {
			const value = initial(view, context);
			if (value !== undefined) described.initial = structuredClone(value);
		}
		return described;
	});
}

/** First field whose value is not one of its `choices` for this view. */
export function invalidChoiceField(
	fields: SandboxFields | StandardSchema,
	payload: unknown,
	// biome-ignore lint/suspicious/noExplicitAny: any game view
	view: SandboxActionView<any>,
): string | undefined {
	if (isStandardSchema(fields) || !isRecord(payload)) return undefined;
	for (const [key, field] of Object.entries(fields)) {
		const value = payload[key];
		if (!field.choices || value === undefined || value === null) continue;
		const allowed = new Set(field.choices(view).map((choice) => choice.value));
		const used = Array.isArray(value)
			? value
			: isRecord(value)
				? Object.keys(value)
				: [value];
		if (used.some((item) => typeof item !== 'string' || !allowed.has(item)))
			return key;
	}
	return undefined;
}

/** Player-target fields (`targetField('player')`) are checked against the match's seats (`null` = no player). */
export function invalidPlayerField(
	fields: SandboxFields | StandardSchema,
	payload: unknown,
	players: readonly { id: string }[],
): string | undefined {
	if (isStandardSchema(fields) || !isRecord(payload)) return undefined;
	const seats = new Set(players.map((p) => p.id));
	for (const [key, field] of Object.entries(fields)) {
		if (field.type !== 'target' || field.target !== 'player') continue;
		const value = payload[key];
		const ids = Array.isArray(value)
			? value
			: value === undefined || value === null
				? []
				: [value];
		if (ids.some((id) => typeof id !== 'string' || !seats.has(id))) return key;
	}
	return undefined;
}
