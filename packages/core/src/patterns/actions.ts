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

/**
 * Bot candidate tier: every `required` candidate outranks every `optional`
 * one, which outranks every `fallback`, regardless of utility.
 */
export type ActionPriority = 'required' | 'optional' | 'fallback';

/**
 * Bot heuristic attached to an action, card or structure definition (ranked by
 * `@bame/bot`). It receives the same projected view a human player would see.
 */
export interface ActionUtility<
	TPayload = unknown,
	TView = unknown,
	TBot = unknown,
	TTag extends string = string,
> {
	utility: (view: TView, candidate: TPayload, bot?: TBot) => number;
	candidates: (view: TView, bot?: TBot) => readonly TPayload[];
	priority?: ActionPriority;
	/** Successful uses per bot turn in one runtime; a reload starts a new budget. */
	maxUsesPerTurn?: number;
	/** Personality traits this heuristic expresses (drives trait bias). */
	tags?: readonly TTag[];
}

/**
 * Game-specific types an action catalog is parameterized by. Every key is
 * optional; omitted ones fall back to permissive defaults.
 */
export interface ActionTypes {
	/** Move context `execute` receives. */
	context?: unknown;
	/** Projected view `available`, `canPerform` and `ai` receive. */
	view?: unknown;
	/** Rules object `interactionFor` receives. */
	rules?: unknown;
	/** Bot context passed to `ai`. */
	bot?: unknown;
	phase?: string;
	/** Extra game-specific metadata fields on every action. */
	extra?: object;
	fieldKind?: string;
	boardTarget?: string;
	/** Bot personality traits `ai.tags` may use. */
	tag?: string;
}

type Slot<T, K extends keyof ActionTypes, D> = T extends Record<K, infer V>
	? V
	: D;
type TextSlot<T, K extends keyof ActionTypes, D extends string> = Extract<
	Slot<T, K, D>,
	string
>;

type ActionCore<T extends ActionTypes> = {
	id: string;
	name: Text;
	description?: Text;
	phases?: readonly TextSlot<T, 'phase', string>[];
	permission?: ActionPermission;
	reversible?: boolean;
	interaction?: ActionInteraction<
		TextSlot<T, 'fieldKind', ActionInteractionFieldKind>,
		TextSlot<T, 'boardTarget', string>
	>;
	interactionFor?: (
		rules: Slot<T, 'rules', unknown>,
	) => ActionInteraction<
		TextSlot<T, 'fieldKind', ActionInteractionFieldKind>,
		TextSlot<T, 'boardTarget', string>
	>;
	hiddenRejections?: readonly string[];
	available?: (view: Slot<T, 'view', unknown>) => boolean | ActionRejection;
};

type ActionHandlers<T extends ActionTypes, TPayload, TCandidate> = {
	execute: (
		ctx: Slot<T, 'context', unknown>,
		payload: TPayload,
		// biome-ignore lint/suspicious/noConfusingVoidType: allow action handlers with no return statement
	) => ActionExecuteResult | void;
	canPerform?: (
		view: Slot<T, 'view', unknown>,
		payload: TPayload,
	) => boolean | ActionRejection;
	ai?: ActionUtility<
		TCandidate,
		Slot<T, 'view', unknown>,
		Slot<T, 'bot', unknown>,
		TextSlot<T, 'tag', string>
	>;
};

/** A registered action: payloads are `unknown` until parsed against `schema`. */
export type ActionDefinition<T extends ActionTypes = ActionTypes> = Slot<
	T,
	'extra',
	Record<never, never>
> &
	ActionCore<T> & { schema: StandardSchema } & ActionHandlers<
		T,
		unknown,
		unknown
	>;

/** An action as authored: `schema` types the payload of `execute`, `canPerform` and `ai`. */
export type AuthoredAction<
	TSchema extends StandardSchema,
	T extends ActionTypes = ActionTypes,
> = Slot<T, 'extra', Record<never, never>> &
	ActionCore<T> & { schema: TSchema } & ActionHandlers<
		T,
		InferSchemaOutput<TSchema>,
		InferSchemaInput<TSchema>
	>;

/**
 * Define a declarative game action whose `schema` (any Standard Schema v1,
 * including Valibot) drives the payload types of `execute`, `canPerform`, and `ai`.
 */
export function defineAction<
	TSchema extends StandardSchema,
	T extends ActionTypes = ActionTypes,
>(definition: AuthoredAction<TSchema, T>): ActionDefinition<T> {
	// Only the payload parameter types widen to `unknown`; dispatchers parse
	// against `schema` before calling these.
	return definition as unknown as ActionDefinition<T>;
}

/** Create a game-typed `defineAction` with the game's `ActionTypes` pre-bound. */
export function createActionDefiner<T extends ActionTypes = ActionTypes>() {
	return <TSchema extends StandardSchema>(
		definition: AuthoredAction<TSchema, T>,
	): ActionDefinition<T> => defineAction<TSchema, T>(definition);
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
