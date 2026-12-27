import type {
	EndIfContext,
	ErrorInput,
	GameResult,
	InvalidMove,
	MatchView,
	MoveCheck,
	MoveContext,
	PlayerRef,
	TurnDirective,
} from '@bame/core';
import type { SettingsBundle, StandardSchema, Text } from '@bame/core/patterns';
import {
	describeFields,
	isStandardSchema,
	type PayloadOf,
	type SandboxChoice,
	type SandboxFieldDescriptor,
	type SandboxFields,
} from './fields.js';

/** Built-in sandbox action ids whose audience can be configured per game. */
export type BuiltinSandboxActionId =
	| 'sandbox:configure'
	| 'sandbox:pause'
	| 'sandbox:step'
	| 'sandbox:control'
	| 'sandbox:takeTurn';

/** Built-in sandbox keys on `state.sandbox`. */
export interface SandboxCoreState {
	/** Pause every seat that is not `controlled` (default `false`). */
	paused: boolean;
	/** Seats driven by humans; pause never blocks them (default: first player). */
	controlled: string[];
	/** Who may call `sandboxEdit` (default `'all'`). */
	editors: string[] | 'all';
	/** Allowed action/option audience tags for this match (default `'all'`). */
	audience?: string[] | 'all';
	/** Moves a paused, non-controlled seat may still make (`sandbox:step`). */
	stepBudget: number;
	/** Plugin ids enabled for this match, fixed at setup. */
	plugins: string[];
}

/** `state.sandbox`: the built-in keys plus the enabled plugins' option values. */
export type SandboxSlice<TOptions = Record<string, unknown>> =
	SandboxCoreState & { options: TOptions };

export type SandboxState<
	TState = unknown,
	TOptions = Record<string, unknown>,
> = TState & { sandbox: SandboxSlice<TOptions> };

/**
 * What sandbox actions see of the caller's match: its view without storage
 * metadata (id, version, timestamps), so it can be built inside a move too.
 */
export type SandboxActionView<TView = unknown> = Pick<
	MatchView<TView>,
	'playerId' | 'players' | 'state' | 'turn' | 'status'
>;

export type SandboxContext<
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	TConfig = unknown,
	TOptions = Record<string, unknown>,
> = MoveContext<SandboxState<TState, TOptions>, TConfig>;

export type SandboxBehavior =
	| 'stay-open'
	| 'pick-on-board'
	| 'collapse-preview'
	| 'timeline'
	| 'override';

export type Availability = true | false | ErrorInput;

export const SANDBOX_ERROR_CODES = {
	paused: 'SANDBOX_PAUSED',
	forbidden: 'SANDBOX_FORBIDDEN',
	unknownAction: 'SANDBOX_UNKNOWN_ACTION',
	invalidPayload: 'SANDBOX_INVALID_PAYLOAD',
	unavailable: 'SANDBOX_UNAVAILABLE',
} as const;

export interface SandboxActionDefinition<
	TFields,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TView = any,
	TConfig = unknown,
> {
	/** `'<namespace>:<name>'`; the `sandbox:` namespace is reserved for built-ins. */
	id: string;
	label: Text;
	description?: Text;
	/** Section the action is listed under in UIs (e.g. `'Turn'`); not interpreted. */
	group?: Text;
	/** Label of the UI's submit button (e.g. `'Roll'`); UIs default to a generic one. */
	submit?: Text;
	/**
	 * Whether the action exists in this match at all (e.g. only when its
	 * module is in play). Hidden actions are not listed and fail as
	 * unavailable; use `available` for "not now".
	 */
	visible?: (view: SandboxActionView<SandboxState<TView>>) => boolean;
	/** UI hint for devtools; never interpreted by the engine. */
	behavior?: SandboxBehavior;
	/** With `pick-on-board`: keep picking after each submit. */
	continuous?: boolean;
	fields: TFields;
	/** Free-form tag passed to `beforeEdit`/`afterEdit` hooks (e.g. `'phase'`). */
	reset?: string;
	/** `'checkpoint'` captures an undo checkpoint before executing; otherwise the edit clears it. */
	undo?: 'checkpoint';
	/** Free-form tags (e.g. `'creative'`, `'debug'`); not interpreted. */
	audience?: string[];
	/** State-dependent availability, evaluated against the caller's sandbox view. */
	available?: (view: SandboxActionView<SandboxState<TView>>) => Availability;
	canPerform?: (
		view: SandboxActionView<SandboxState<TView>>,
		payload: PayloadOf<TFields>,
	) => Availability;
	execute: (
		ctx: SandboxContext<TState, TConfig>,
		payload: PayloadOf<TFields>,
		// biome-ignore lint/suspicious/noConfusingVoidType: actions usually mutate state
	) => void | InvalidMove | TurnDirective;
}

export interface SandboxAction<
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TView = any,
> extends Omit<
		SandboxActionDefinition<SandboxFields | StandardSchema, TState, TView>,
		'canPerform' | 'execute' | 'visible'
	> {
	visible?: (view: SandboxActionView<SandboxState<TView>>) => boolean;
	readonly kind: 'bame.sandbox-action';
	canPerform?: (
		view: SandboxActionView<SandboxState<TView>>,
		payload: unknown,
	) => Availability;
	execute: (
		ctx: SandboxContext<TState>,
		payload: unknown,
		// biome-ignore lint/suspicious/noConfusingVoidType: actions usually mutate state
	) => void | InvalidMove | TurnDirective;
}

const ACTION_ID = /^[A-Za-z0-9_.-]+:[A-Za-z0-9_.:-]+$/;

/** Declare one editor action. Payload types are inferred from `fields`. */
export function defineSandboxAction<
	const TFields extends SandboxFields | StandardSchema,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TView = any,
	TConfig = unknown,
>(
	definition: SandboxActionDefinition<TFields, TState, TView, TConfig>,
): SandboxAction<TState, TView> {
	if (!ACTION_ID.test(definition.id))
		throw new Error(
			`Invalid sandbox action id "${definition.id}" (expected "<namespace>:<name>")`,
		);
	if (!isStandardSchema(definition.fields)) describeFields(definition.fields);
	return {
		...definition,
		kind: 'bame.sandbox-action',
	} as unknown as SandboxAction<TState, TView>;
}

export interface SandboxPluginInput<TConfig = unknown> {
	config: TConfig;
	players: readonly PlayerRef[];
}

export interface SandboxSettingInput
	extends Omit<SandboxFieldDescriptor, 'optional' | 'choices'> {
	/** Patch path built into `{ [p0]: { [p1]: value } }` for `sandbox:configure` (default `[key]`). */
	path?: readonly string[];
	/** Optional card title inside `group`; settings sharing `(group, subgroup)` form one card. */
	subgroup?: Text;
	optional?: boolean;
	choices?: readonly SandboxChoice[];
	value: unknown;
}

export interface SandboxPluginDefinition<
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	TConfig = unknown,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TView = any,
	TOptions extends Record<string, unknown> = Record<string, unknown>,
> {
	/** Unique id, stored in `state.sandbox.plugins` when enabled. */
	id: string;
	/** Evaluated once in setup; disabled plugins do not exist for that match. */
	when?: (input: SandboxPluginInput<TConfig>) => boolean;
	/** Runtime toggles, stored flat on `state.sandbox` (e.g. `state.sandbox.freeBuild`). */
	// biome-ignore lint/suspicious/noExplicitAny: inputs are irrelevant here
	options?: SettingsBundle<TOptions, any>;
	/** Runs after the sandbox slice is initialized (e.g. skip a draft, turn options on). */
	setup?: (
		ctx: {
			players: PlayerRef[];
			config: TConfig;
			random: MoveContext<unknown>['random'];
		},
		state: SandboxState<TState, TOptions>,
	) => void;
	actions?: SandboxAction[];
	/** Runs before every edit of the match (any plugin's action). */
	beforeEdit?: (
		ctx: SandboxContext<TState, TConfig, TOptions>,
		action: SandboxAction,
		payload: unknown,
	) => void;
	/** Runs after a successful edit, with the action's outcome. */
	afterEdit?: (
		ctx: SandboxContext<TState, TConfig, TOptions>,
		action: SandboxAction,
		payload: unknown,
		// biome-ignore lint/suspicious/noConfusingVoidType: actions usually return nothing
		outcome: TurnDirective | void,
	) => void;
	/** Runs after every successful non-edit move. */
	afterMove?: (
		ctx: SandboxContext<TState, TConfig, TOptions>,
		move: string,
		args: readonly unknown[],
	) => void;
	/**
	 * Override (or add) moves; applies only while the plugin is enabled.
	 * `base` holds the moves as composed so far (game moves + earlier plugins).
	 */
	moves?: (
		base: Readonly<
			Record<string, SandboxMoveHandler<TState, TConfig, TOptions>>
		>,
	) => Record<string, SandboxMoveHandler<TState, TConfig, TOptions>>;
	/** View-level check middleware for non-edit moves. */
	checkMove?: (
		view: MatchView<SandboxState<TView, TOptions>>,
		move: string,
		args: readonly unknown[],
		next: (
			view: MatchView<SandboxState<TView, TOptions>>,
			move: string,
			args: readonly unknown[],
		) => MoveCheck,
	) => MoveCheck;
	view?: {
		before?: (
			state: SandboxState<TState, TOptions>,
		) => SandboxState<TState, TOptions>;
		after?: (
			view: SandboxState<TView, TOptions>,
			ctx: { state: SandboxState<TState, TOptions>; playerId: string | null },
		) => SandboxState<TView, TOptions>;
	};
	/** `'normal'` (default) keeps the game's end rule; `'never'` keeps the match running. */
	endIf?:
		| 'normal'
		| 'never'
		| ((
				ctx: EndIfContext<SandboxState<TState, TOptions>, TConfig>,
				next: () => GameResult | undefined,
		  ) => GameResult | undefined);
	/** Implements `sandbox:configure` (at most one composed plugin may define it). */
	configure?: (
		ctx: SandboxContext<TState, TConfig, TOptions>,
		patch: unknown,
		// biome-ignore lint/suspicious/noConfusingVoidType: success returns nothing
	) => void | InvalidMove | TurnDirective;
	/** Live game settings for devtools (`sandbox:configure`), listed by `listSandboxSettings`. */
	settings?: (
		view: SandboxActionView<SandboxState<TView, TOptions>>,
	) => readonly SandboxSettingInput[];
	/**
	 * Runtime turn relaxation: return `true` to let a seat make `move` out of
	 * turn although the base game's turn options forbid it. Off unless defined.
	 */
	allowOutOfTurn?: (sandbox: SandboxSlice<TOptions>, move: string) => boolean;
}

/** A move as seen by plugin `moves` overrides (args are validated by the game). */
export type SandboxMoveHandler<
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	TConfig = unknown,
	TOptions extends Record<string, unknown> = Record<string, unknown>,
> = (
	ctx: SandboxContext<TState, TConfig, TOptions>,
	// biome-ignore lint/suspicious/noExplicitAny: move arguments are game-defined
	...args: any[]
) => unknown;

/**
 * A (possibly composed) plugin. The type parameters are the game types its
 * hooks were written for; `createSandboxGame` rejects a plugin whose state,
 * config or view do not match the wrapped game at compile time.
 */
export interface SandboxPlugin<
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	TOptions extends Record<string, unknown> = Record<string, unknown>,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TConfig = any,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TView = any,
> {
	readonly kind: 'bame.sandbox-plugin';
	readonly id: string;
	/** Flattened plugin definitions, in hook order. */
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous plugins
	readonly parts: readonly SandboxPluginDefinition<any, any, any, any>[];
	/** Phantom types only. */
	readonly __types?: {
		state: TState;
		options: TOptions;
		config: TConfig;
		view: TView;
	};
}

/** The game types a plugin was written for. */
export type SandboxPluginTypes<P> = P extends SandboxPlugin<
	infer S,
	infer O,
	infer C,
	infer V
>
	? { state: S; options: O; config: C; view: V }
	: never;

export function defineSandboxPlugin<
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TState = any,
	TConfig = unknown,
	// biome-ignore lint/suspicious/noExplicitAny: loosely typed by default
	TView = any,
	TOptions extends Record<string, unknown> = Record<string, unknown>,
>(
	definition: SandboxPluginDefinition<TState, TConfig, TView, TOptions>,
): SandboxPlugin<TState, TOptions, TConfig, TView> {
	if (!definition.id || typeof definition.id !== 'string')
		throw new Error('Sandbox plugin id must be a non-empty string');
	const plugin: SandboxPlugin<TState, TOptions, TConfig, TView> = {
		kind: 'bame.sandbox-plugin',
		id: definition.id,
		parts: [definition],
	};
	validateParts(plugin.parts);
	return plugin;
}

type UnionToIntersection<U> = (
	U extends unknown
		? (arg: U) => void
		: never
) extends (arg: infer I) => void
	? I
	: never;
/** Intersection of a type across plugins; loosely typed (`any`) plugins don't narrow it. */
// biome-ignore lint/suspicious/noExplicitAny: loosely typed plugins stay loose
type Joined<T> = 0 extends 1 & T ? any : UnionToIntersection<T>;

/**
 * Compose plugins (e.g. base game + one per expansion module). Throws on
 * duplicate plugin ids, action ids or option keys; hooks run in argument order.
 */
export function composeSandboxPlugins<
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous plugins
	P extends SandboxPlugin<any, any, any, any>[],
>(
	...plugins: P
): SandboxPlugin<
	Joined<SandboxPluginTypes<P[number]>['state']>,
	UnionToIntersection<SandboxPluginTypes<P[number]>['options']> &
		Record<string, unknown>,
	Joined<SandboxPluginTypes<P[number]>['config']>,
	Joined<SandboxPluginTypes<P[number]>['view']>
> {
	const parts = plugins.flatMap((plugin) => plugin.parts);
	validateParts(parts);
	return {
		kind: 'bame.sandbox-plugin',
		id: parts.map((part) => part.id).join('+'),
		parts,
	};
}

/** Static plugin checks shared by `defineSandboxPlugin` and composition. */
export function validateParts(
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous plugins
	parts: readonly SandboxPluginDefinition<any, any, any, any>[],
): void {
	const pluginIds = new Set<string>();
	const actionIds = new Set<string>();
	const optionKeys = new Set<string>();
	let configurers = 0;
	for (const part of parts) {
		if (pluginIds.has(part.id))
			throw new Error(`Duplicate sandbox plugin id "${part.id}"`);
		pluginIds.add(part.id);
		for (const action of part.actions ?? []) {
			if (action?.kind !== 'bame.sandbox-action')
				throw new Error(
					`Plugin "${part.id}" has an invalid sandbox action (use defineSandboxAction)`,
				);
			if (action.id.startsWith('sandbox:'))
				throw new Error(
					`Sandbox action "${action.id}" uses the reserved "sandbox:" namespace`,
				);
			if (actionIds.has(action.id))
				throw new Error(`Duplicate sandbox action id "${action.id}"`);
			actionIds.add(action.id);
		}
		for (const key of Object.keys(part.options?.fields ?? {})) {
			if (optionKeys.has(key))
				throw new Error(
					`Sandbox option "${key}" of plugin "${part.id}" collides with another plugin option`,
				);
			optionKeys.add(key);
		}
		if (part.configure) configurers++;
		if (part.settings && !part.configure)
			throw new Error(
				`Sandbox plugin "${part.id}" defines settings without configure`,
			);
	}
	if (configurers > 1)
		throw new Error('At most one sandbox plugin may implement configure');
}
