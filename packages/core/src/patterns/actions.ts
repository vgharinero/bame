import type { InvalidMove, TurnDirective } from '../engine/invalid.js';
import type { Text } from './messages.js';
import type {
	InferSchemaInput,
	InferSchemaOutput,
	StandardSchema,
	StandardSchemaResult,
} from './schema.js';
import { parseSchema, safeParseSchema } from './schema.js';

export type ActionInteractionFieldKind =
	| 'choice'
	| 'number'
	| 'boolean'
	| 'text'
	| 'player'
	| 'target'
	| 'list'
	| 'counts'
	| (string & {});

export interface ActionInteractionField<
	TFieldKind extends string = ActionInteractionFieldKind,
> {
	key: string;
	label: Text;
	kind: TFieldKind;
	options?: readonly string[];
	optional?: boolean;
}

export type ActionInteraction<
	TFieldKind extends string = ActionInteractionFieldKind,
	TBoardTarget extends string = string,
> =
	| {
			kind: 'board';
			target: TBoardTarget;
			key: string;
			next?: ActionInteraction<TFieldKind, TBoardTarget>;
	  }
	| {
			kind: 'confirm';
	  }
	| {
			kind: 'custom';
			rendererId: string;
	  }
	| {
			kind: 'fields';
			fields: readonly ActionInteractionField<TFieldKind>[];
	  };

export type ActionPermission = 'active' | 'waiting' | 'any';

export interface ActionRejection {
	code: string;
	params?: Record<string, unknown>;
}

export type ActionExecuteResult = InvalidMove | TurnDirective | undefined;

export interface ActionUtility<
	TPayload = unknown,
	TView = unknown,
	TBot = unknown,
	TTag extends string = string,
> {
	utility: (view: TView, candidate: TPayload, bot?: TBot) => number;
	candidates: (view: TView, bot?: TBot) => readonly TPayload[];
	priority?: 'required' | 'optional' | 'fallback';
	maxUsesPerTurn?: number;
	tags?: readonly TTag[];
}

export type ActionDefinition<
	TContext = unknown,
	TView = unknown,
	TRules = unknown,
	TBot = unknown,
	TPhase extends string = string,
	TExtra extends object = Record<never, never>,
	TFieldKind extends string = ActionInteractionFieldKind,
	TBoardTarget extends string = string,
	TTag extends string = string,
> = TExtra & {
	id: string;
	name: Text;
	description?: Text;
	schema: StandardSchema;
	phases?: readonly TPhase[];
	permission?: ActionPermission;
	reversible?: boolean;
	interaction?: ActionInteraction<TFieldKind, TBoardTarget>;
	interactionFor?: (
		rules: TRules,
	) => ActionInteraction<TFieldKind, TBoardTarget>;
	hiddenRejections?: readonly string[];
	available?: (view: TView) => boolean | ActionRejection;
	canPerform?: (view: TView, payload: unknown) => boolean | ActionRejection;
	execute: (
		ctx: TContext,
		payload: unknown,
		// biome-ignore lint/suspicious/noConfusingVoidType: allow action handlers with no return statement
	) => ActionExecuteResult | void;
	ai?: ActionUtility<unknown, TView, TBot, TTag>;
};

export type AuthoredAction<
	TSchema extends StandardSchema,
	TContext = unknown,
	TView = unknown,
	TRules = unknown,
	TBot = unknown,
	TPhase extends string = string,
	TExtra extends object = Record<never, never>,
	TFieldKind extends string = ActionInteractionFieldKind,
	TBoardTarget extends string = string,
	TTag extends string = string,
> = Omit<
	ActionDefinition<
		TContext,
		TView,
		TRules,
		TBot,
		TPhase,
		TExtra,
		TFieldKind,
		TBoardTarget,
		TTag
	>,
	'schema' | 'execute' | 'canPerform' | 'ai'
> & {
	schema: TSchema;
	execute: (
		ctx: TContext,
		payload: InferSchemaOutput<TSchema>,
		// biome-ignore lint/suspicious/noConfusingVoidType: allow action handlers with no return statement
	) => ActionExecuteResult | void;
	canPerform?: (
		view: TView,
		payload: InferSchemaOutput<TSchema>,
	) => boolean | ActionRejection;
	ai?: ActionUtility<InferSchemaInput<TSchema>, TView, TBot, TTag>;
};

/**
 * Define a declarative game action whose `schema` (any Standard Schema v1,
 * including Valibot) drives the payload types of `execute`, `canPerform`, and `ai`.
 */
export function defineAction<
	TSchema extends StandardSchema,
	TContext = unknown,
	TView = unknown,
	TRules = unknown,
	TBot = unknown,
	TPhase extends string = string,
	TExtra extends object = Record<never, never>,
	TFieldKind extends string = ActionInteractionFieldKind,
	TBoardTarget extends string = string,
	TTag extends string = string,
>(
	definition: AuthoredAction<
		TSchema,
		TContext,
		TView,
		TRules,
		TBot,
		TPhase,
		TExtra,
		TFieldKind,
		TBoardTarget,
		TTag
	>,
): ActionDefinition<
	TContext,
	TView,
	TRules,
	TBot,
	TPhase,
	TExtra,
	TFieldKind,
	TBoardTarget,
	TTag
> {
	const { execute, canPerform, ai, ...rest } = definition;
	return {
		...rest,
		execute: (ctx: TContext, payload: unknown) =>
			execute(ctx, payload as InferSchemaOutput<TSchema>),
		...(canPerform
			? {
					canPerform: (view: TView, payload: unknown) =>
						canPerform(view, payload as InferSchemaOutput<TSchema>),
				}
			: {}),
		...(ai
			? {
					ai: {
						...ai,
						candidates: (view: TView, bot?: TBot) => ai.candidates(view, bot),
						utility: (view: TView, payload: unknown, bot?: TBot) =>
							ai.utility(view, payload as InferSchemaInput<TSchema>, bot),
					},
				}
			: {}),
	} as unknown as ActionDefinition<
		TContext,
		TView,
		TRules,
		TBot,
		TPhase,
		TExtra,
		TFieldKind,
		TBoardTarget,
		TTag
	>;
}

/** Create a game-typed `defineAction` helper with pre-bound context, view, rules, bot, phase, extra, and interaction types. */
export function createActionDefiner<
	TContext = unknown,
	TView = unknown,
	TRules = unknown,
	TBot = unknown,
	TPhase extends string = string,
	TExtra extends object = Record<never, never>,
	TFieldKind extends string = ActionInteractionFieldKind,
	TBoardTarget extends string = string,
	TTag extends string = string,
>() {
	return <TSchema extends StandardSchema>(
		definition: AuthoredAction<
			TSchema,
			TContext,
			TView,
			TRules,
			TBot,
			TPhase,
			TExtra,
			TFieldKind,
			TBoardTarget,
			TTag
		>,
	): ActionDefinition<
		TContext,
		TView,
		TRules,
		TBot,
		TPhase,
		TExtra,
		TFieldKind,
		TBoardTarget,
		TTag
	> => defineAction(definition);
}

/** Validate an untrusted action payload synchronously against `action.schema`. */
export function safeParseActionPayload(
	action: { schema: StandardSchema },
	input: unknown,
): StandardSchemaResult<unknown> {
	return safeParseSchema(action.schema, input);
}

/** Parse an untrusted action payload synchronously against `action.schema` or throw `BameError`. */
export function parseActionPayload(
	action: { schema: StandardSchema },
	input: unknown,
): unknown {
	return parseSchema(action.schema, input, 'INVALID_ARGUMENTS');
}

/** Resolve static or rules-dependent interaction metadata for a UI renderer. */
export function resolveActionInteraction<
	TRules,
	TFieldKind extends string = ActionInteractionFieldKind,
	TBoardTarget extends string = string,
>(
	action: {
		interaction?: ActionInteraction<TFieldKind, TBoardTarget>;
		interactionFor?: (
			rules: TRules,
		) => ActionInteraction<TFieldKind, TBoardTarget>;
	},
	rules: TRules,
): ActionInteraction<TFieldKind, TBoardTarget> | undefined {
	return action.interactionFor
		? action.interactionFor(rules)
		: action.interaction;
}
