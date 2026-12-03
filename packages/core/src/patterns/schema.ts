import { BameError } from '../engine/errors.js';

export interface StandardSchemaPathItem {
	readonly key: PropertyKey;
}

export interface StandardSchemaIssue {
	readonly message: string;
	readonly path?: readonly (PropertyKey | StandardSchemaPathItem)[] | undefined;
}

export interface StandardSchemaSuccessResult<TOutput> {
	readonly value: TOutput;
	readonly issues?: undefined;
}

export interface StandardSchemaFailureResult {
	readonly issues: readonly StandardSchemaIssue[];
}

export type StandardSchemaResult<TOutput> =
	| StandardSchemaSuccessResult<TOutput>
	| StandardSchemaFailureResult;

export interface StandardSchemaProps<TInput = unknown, TOutput = TInput> {
	readonly version: 1;
	readonly vendor: string;
	readonly validate: (
		value: unknown,
	) => StandardSchemaResult<TOutput> | Promise<StandardSchemaResult<TOutput>>;
	readonly types?:
		| {
				readonly input: TInput;
				readonly output: TOutput;
		  }
		| undefined;
}

/**
 * Standard Schema v1 interface. Compatible with Valibot v1, Zod, ArkType,
 * and `@bame/core/patterns` built-in zero-dependency schemas.
 */
export interface StandardSchema<TInput = unknown, TOutput = TInput> {
	readonly '~standard': StandardSchemaProps<TInput, TOutput>;
}

export type InferSchemaInput<TSchema extends StandardSchema> =
	TSchema extends StandardSchema<infer TInput, unknown> ? TInput : never;

export type InferSchemaOutput<TSchema extends StandardSchema> =
	TSchema extends StandardSchema<unknown, infer TOutput> ? TOutput : never;

const FORBIDDEN_IDS = new Set(['__proto__', 'prototype', 'constructor']);

/** Guard against empty, oversized, or prototype-polluting identifiers. */
export function isValidIdentifier(
	value: unknown,
	maxLength = 199,
): value is string {
	return (
		typeof value === 'string' &&
		value.length > 0 &&
		value.length <= maxLength &&
		!FORBIDDEN_IDS.has(value)
	);
}

/** Create a zero-dependency Standard Schema v1 validator. */
export function createStandardSchema<TInput = unknown, TOutput = TInput>(
	validate: (value: unknown) => StandardSchemaResult<TOutput>,
	vendor = 'bame',
): StandardSchema<TInput, TOutput> {
	return {
		'~standard': {
			version: 1,
			vendor,
			validate,
		},
	};
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
	return (
		(typeof value === 'object' || typeof value === 'function') &&
		value !== null &&
		'then' in value &&
		typeof (value as { then?: unknown }).then === 'function'
	);
}

/** Synchronously validate `value` against any Standard Schema v1 object. */
export function safeParseSchema<TSchema extends StandardSchema>(
	schema: TSchema,
	value: unknown,
): StandardSchemaResult<InferSchemaOutput<TSchema>> {
	const result = schema['~standard'].validate(value);
	if (isPromiseLike(result)) {
		throw new Error(
			'Async schemas are not supported in synchronous validation',
		);
	}
	return result as StandardSchemaResult<InferSchemaOutput<TSchema>>;
}

function formatIssuePath(
	path: StandardSchemaIssue['path'],
): string | undefined {
	if (!path || path.length === 0) return undefined;
	return path
		.map((segment) =>
			typeof segment === 'object' && segment !== null && 'key' in segment
				? String(segment.key)
				: String(segment),
		)
		.join('.');
}

/** Parse `value` synchronously against a Standard Schema v1 object or throw `BameError`. */
export function parseSchema<TSchema extends StandardSchema>(
	schema: TSchema,
	value: unknown,
	code = 'INVALID_INPUT',
): InferSchemaOutput<TSchema> {
	const result = safeParseSchema(schema, value);
	if (!result.issues) return result.value;
	const first = result.issues[0];
	const path = formatIssuePath(first?.path);
	const message = path
		? `${path}: ${first?.message ?? 'Invalid value'}`
		: (first?.message ?? 'Invalid value');
	throw new BameError({
		code,
		message,
		params: {
			issues: result.issues.map((issue) => ({
				message: issue.message,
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
			})),
		},
	});
}

/** Return `true` when `value` satisfies `schema` synchronously. */
export function isValidSchema(schema: StandardSchema, value: unknown): boolean {
	return !safeParseSchema(schema, value).issues;
}
