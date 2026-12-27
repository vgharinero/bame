import {
	type ErrorInput,
	type ExtendedGame,
	extendGame,
	type Game,
	type GameResult,
	invalid,
	isInvalidMove,
	isTurnDirective,
	type MatchView,
	type MoveCheck,
	type MoveContext,
	type MoveMap,
	type ViewContext,
} from '@bame/core';
import { captureCheckpoint } from '@bame/core/patterns';
import { builtinActions } from './builtins.js';
import {
	type Availability,
	type BuiltinSandboxActionId,
	SANDBOX_ERROR_CODES,
	type SandboxAction,
	type SandboxActionView,
	type SandboxCoreState,
	type SandboxPlugin,
	type SandboxPluginDefinition,
	type SandboxPluginTypes,
	type SandboxSettingInput,
	type SandboxSlice,
	type SandboxState,
	validateParts,
} from './define.js';
import {
	describeFields,
	invalidChoiceField,
	invalidPlayerField,
	parsePayload,
	type SandboxChoice,
	type SandboxFieldDescriptor,
} from './fields.js';

// biome-ignore lint/suspicious/noExplicitAny: heterogeneous game shape
type AnyGame = Game<any, any, any, any>;
// biome-ignore lint/suspicious/noExplicitAny: heterogeneous plugins
type Part = SandboxPluginDefinition<any, any, any, any>;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
type StateIn<G> = G extends Game<infer S, any, any, any> ? S : never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
type ViewIn<G> = G extends Game<any, any, any, infer V> ? V : never;
// biome-ignore lint/suspicious/noExplicitAny: type extractor
type ConfigIn<G> = G extends Game<any, any, infer C, any> ? C : never;
type OptionsIn<P> = SandboxPluginTypes<P>['options'];

/**
 * `unknown` when the plugin's hooks were written for this game's state,
 * config and view; otherwise a readable compile error on the `plugin` argument.
 */
export type SandboxPluginCompatibility<TGame, TPlugin> = [
	SandboxState<StateIn<TGame>, OptionsIn<TPlugin>>,
] extends [
	SandboxState<SandboxPluginTypes<TPlugin>['state'], OptionsIn<TPlugin>>,
]
	? [ConfigIn<TGame>] extends [SandboxPluginTypes<TPlugin>['config']]
		? [SandboxState<ViewIn<TGame>, OptionsIn<TPlugin>>] extends [
				SandboxState<SandboxPluginTypes<TPlugin>['view'], OptionsIn<TPlugin>>,
			]
			? unknown
			: {
					'Sandbox plugin view type does not match the game view': SandboxPluginTypes<TPlugin>['view'];
				}
		: {
				'Sandbox plugin config type does not match the game config': SandboxPluginTypes<TPlugin>['config'];
			}
	: {
			'Sandbox plugin state type does not match the game state': SandboxPluginTypes<TPlugin>['state'];
		};
type AnyState = SandboxState<Record<string, unknown>>;
type Ctx = MoveContext<AnyState, unknown>;

export interface SandboxGameOptions {
	/** Suffix for the game name (default `'sandbox'` → `${game.name}-sandbox`). */
	name?: string;
	/** Initial values for the built-in slice (e.g. `{ paused: true }`). */
	defaults?: Partial<Omit<SandboxCoreState, 'plugins'>>;
	/** Audience tags for built-in actions other than `sandbox:option`. */
	builtinAudience?: Partial<Record<BuiltinSandboxActionId, string[]>>;
	/**
	 * Checkpoint-undo integration for `undo: 'checkpoint'` actions. Only used
	 * when the state already has the checkpoint key, so games without
	 * checkpoint undo are untouched.
	 */
	checkpoint?: { key?: string; omitKeys?: readonly string[] };
}

export type SandboxEditMove = (
	ctx: MoveContext<AnyState, unknown>,
	id: string,
	payload?: unknown,
) => ReturnType<SandboxAction['execute']>;

export type SandboxGame<TGame extends AnyGame, TOptions> = ExtendedGame<
	TGame,
	SandboxState<StateIn<TGame>, TOptions>,
	SandboxState<ViewIn<TGame>, TOptions>,
	{ sandboxEdit: SandboxEditMove }
>;

interface Registry {
	parts: readonly Part[];
	actions: Map<string, { action: SandboxAction; part: string | null }>;
	builtinAudience?: Partial<Record<BuiltinSandboxActionId, string[]>>;
	enabled(sandbox: SandboxSlice): readonly Part[];
	edit(
		view: SandboxActionView<AnyState>,
		id: string,
		payload: unknown,
		options: { probe: boolean },
	): Availability;
}

const registries = new WeakMap<object, Registry>();

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** `true` when `state` (or a view's state) carries a sandbox slice. */
export function isSandboxState<T>(
	state: T,
): state is T & { sandbox: SandboxSlice } {
	if (!isRecord(state) || !isRecord(state.sandbox)) return false;
	const { sandbox } = state;
	return (
		typeof sandbox.paused === 'boolean' &&
		Array.isArray(sandbox.controlled) &&
		Array.isArray(sandbox.plugins) &&
		isRecord(sandbox.options)
	);
}

const fail = (code: string, params?: Record<string, unknown>): ErrorInput =>
	params ? { code, params } : { code };

/** `true` when `playerId` may call `sandboxEdit` under `sandbox.editors`. */
export const isSandboxEditor = (
	sandbox: SandboxCoreState,
	playerId: string | null,
): boolean =>
	playerId !== null &&
	(sandbox.editors === 'all' || sandbox.editors.includes(playerId));

const optionAudience = (field: {
	meta?: Record<string, unknown>;
}): string[] | undefined => {
	const raw = field.meta?.audience;
	return Array.isArray(raw) && raw.every((tag) => typeof tag === 'string')
		? [...raw]
		: undefined;
};

const matchesAudience = (
	itemAudience: readonly string[] | undefined,
	allowed: readonly string[] | 'all',
): boolean => {
	if (allowed === 'all') return true;
	if (!itemAudience || itemAudience.length === 0) return false;
	return itemAudience.some((tag) => allowed.includes(tag));
};

const normalizeAudience = (
	audience: string | string[] | 'all' | undefined,
): string[] | 'all' => {
	if (!audience || audience === 'all') return 'all';
	return Array.isArray(audience) ? audience : [audience];
};

const intersectAudience = (
	requested: string | string[] | 'all' | undefined,
	matchAudience: string[] | 'all' | undefined,
): string[] | 'all' => {
	const a = normalizeAudience(requested);
	const b = normalizeAudience(matchAudience);
	if (a === 'all') return b;
	if (b === 'all') return a;
	return a.filter((tag) => b.includes(tag));
};

/**
 * Wrap a game into a sandbox: one free `sandboxEdit(id, payload)` move for
 * every editor action, pause/step/seat control, plugin options and hooks.
 * Rules are unchanged by default; plugins opt into relaxations at runtime.
 */
export function createSandboxGame<
	TGame extends AnyGame,
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous plugins
	TPlugin extends SandboxPlugin<any, any, any, any>,
>(
	game: TGame,
	plugin: TPlugin & SandboxPluginCompatibility<TGame, TPlugin>,
	options: SandboxGameOptions = {},
): SandboxGame<TGame, OptionsIn<TPlugin>> {
	const parts = plugin.parts;
	validateParts(parts);
	const enabledCache = new WeakMap<readonly string[], readonly Part[]>();
	const enabled = (sandbox: SandboxSlice): readonly Part[] => {
		const ids = sandbox.plugins;
		let list = enabledCache.get(ids);
		if (!list) {
			list = parts.filter((part) => ids.includes(part.id));
			enabledCache.set(ids, list);
		}
		return list;
	};

	const actions: Registry['actions'] = new Map();
	for (const action of builtinActions({ enabledParts: enabled }))
		actions.set(action.id, { action, part: null });
	for (const part of parts)
		for (const action of part.actions ?? [])
			actions.set(action.id, { action, part: part.id });

	const checkpointKey = options.checkpoint?.key ?? 'checkpoint';
	const relaxesTurns = parts.some((part) => part.allowOutOfTurn);

	/**
	 * Pause gate shared by `checkMove` (views) and `beforeMove` (state): a paused
	 * table only lets controlled seats (or a stepped move) through. Turn order
	 * itself is the engine's job (see `turn.allowOutOfTurn` below).
	 */
	const gate = (
		sandbox: SandboxSlice,
		playerId: string | null,
		move: string,
	): ErrorInput | 'step' | undefined => {
		if (move === 'sandboxEdit' || playerId === null) return undefined;
		if (!sandbox.paused || sandbox.controlled.includes(playerId))
			return undefined;
		return sandbox.stepBudget > 0 ? 'step' : fail(SANDBOX_ERROR_CODES.paused);
	};

	/** Editor rights, audience, action lookup, payload and availability checks. */
	const checkEdit = (
		view: SandboxActionView<AnyState>,
		id: unknown,
		payload: unknown,
		{ probe }: { probe: boolean },
	): Availability => {
		if (!isSandboxState(view.state))
			return fail(SANDBOX_ERROR_CODES.unknownAction);
		const { sandbox } = view.state;
		if (view.status !== 'active') return false;
		if (!isSandboxEditor(sandbox, view.playerId))
			return fail(SANDBOX_ERROR_CODES.forbidden);
		const entry = typeof id === 'string' ? actions.get(id) : undefined;
		if (
			!entry ||
			(entry.part !== null && !sandbox.plugins.includes(entry.part))
		)
			return fail(SANDBOX_ERROR_CODES.unknownAction, { id });
		const { action } = entry;
		const matchAudience = sandbox.audience ?? 'all';
		const isRestricted = matchAudience !== 'all';
		if (isRestricted) {
			if (action.id === 'sandbox:option') {
				if (probe) {
					const hasAllowedOption = enabled(sandbox).some((part) =>
						Object.values(part.options?.fields ?? {}).some((field) =>
							matchesAudience(optionAudience(field), matchAudience),
						),
					);
					if (!hasAllowedOption) return fail(SANDBOX_ERROR_CODES.forbidden);
				}
			} else if (entry.part === null) {
				if (
					!matchesAudience(
						options.builtinAudience?.[action.id as BuiltinSandboxActionId],
						matchAudience,
					)
				)
					return fail(SANDBOX_ERROR_CODES.forbidden);
			} else if (!matchesAudience(action.audience, matchAudience)) {
				return fail(SANDBOX_ERROR_CODES.forbidden);
			}
		}
		if (action.visible && !action.visible(view))
			return fail(SANDBOX_ERROR_CODES.unavailable);
		const available = action.available?.(view) ?? true;
		if (available !== true) return available;
		if (probe) return true;
		const parsed = parsePayload(action.fields, payload);
		if (parsed.issues)
			return fail(SANDBOX_ERROR_CODES.invalidPayload, {
				issues: parsed.issues.map((issue) => ({
					message: issue.message,
					...(issue.path ? { path: issue.path.map(String) } : {}),
				})),
			});
		if (isRestricted && action.id === 'sandbox:option') {
			const key = (parsed.value as { key?: unknown }).key;
			if (typeof key === 'string') {
				for (const part of enabled(sandbox)) {
					const fields = part.options?.fields;
					if (fields && Object.hasOwn(fields, key)) {
						if (!matchesAudience(optionAudience(fields[key]), matchAudience))
							return fail(SANDBOX_ERROR_CODES.forbidden);
						break;
					}
				}
			}
		}
		const field = invalidPlayerField(action.fields, parsed.value, view.players);
		if (field) return fail(SANDBOX_ERROR_CODES.invalidPayload, { field });
		const choice = invalidChoiceField(action.fields, parsed.value, view);
		if (choice)
			return fail(SANDBOX_ERROR_CODES.invalidPayload, { field: choice });
		return action.canPerform?.(view, parsed.value) ?? true;
	};

	let viewState: ((ctx: ViewContext<AnyState, unknown>) => unknown) | undefined;

	/** The caller's sandbox view, rebuilt inside a move. */
	const moveView = (ctx: Ctx): SandboxActionView<AnyState> => {
		const viewCtx = {
			state: structuredClone(ctx.state),
			playerId: ctx.player.id,
			players: structuredClone(ctx.players),
			turn: structuredClone(ctx.turn),
			config: structuredClone(ctx.config),
		};
		return {
			status: 'active',
			players: viewCtx.players,
			playerId: ctx.player.id,
			state: (viewState ? viewState(viewCtx) : viewCtx.state) as AnyState,
			turn: viewCtx.turn,
		};
	};

	const sandboxEdit = (ctx: Ctx, id: string, payload: unknown = {}) => {
		const state = ctx.state;
		if (!isSandboxState(state))
			return invalid({ code: SANDBOX_ERROR_CODES.unknownAction });
		const check = checkEdit(moveView(ctx), id, payload, { probe: false });
		if (check !== true)
			return invalid(
				check === false ? { code: SANDBOX_ERROR_CODES.unavailable } : check,
			);
		const { action } = actions.get(id) as { action: SandboxAction };
		const parsed = parsePayload(action.fields, payload) as { value: unknown };
		const usesCheckpoint = Object.hasOwn(state, checkpointKey);
		const before =
			usesCheckpoint && action.undo === 'checkpoint'
				? captureCheckpoint(state, {
						checkpointKey,
						omitKeys: options.checkpoint?.omitKeys,
					})
				: null;
		const hooks = enabled(state.sandbox);
		for (const part of hooks) part.beforeEdit?.(ctx, action, parsed.value);
		const outcome = action.execute(ctx, parsed.value);
		if (isInvalidMove(outcome)) return outcome;
		const directive = isTurnDirective(outcome) ? outcome : undefined;
		for (const part of enabled(ctx.state.sandbox))
			part.afterEdit?.(ctx, action, parsed.value, directive);
		if (usesCheckpoint)
			(ctx.state as Record<string, unknown>)[checkpointKey] = before;
		return directive ?? ctx.keepTurn();
	};

	type Erased = Game<
		Record<string, unknown>,
		MoveMap<Record<string, unknown>>,
		unknown,
		Record<string, unknown>
	>;
	const extended = extendGame<
		Erased,
		AnyState,
		AnyState,
		{ sandboxEdit: SandboxEditMove }
	>(game as unknown as Erased, {
		name: options.name ?? 'sandbox',
		setup(ctx, base) {
			const state = base as AnyState;
			const input = { config: ctx.config, players: ctx.players };
			const on = parts.filter((part) => !part.when || part.when(input));
			const slice: SandboxSlice = {
				paused: false,
				controlled: [ctx.players[0].id],
				editors: 'all',
				audience: 'all',
				stepBudget: 0,
				...structuredClone(options.defaults ?? {}),
				plugins: on.map((part) => part.id),
				options: {},
			};
			for (const part of on)
				Object.assign(
					slice.options,
					structuredClone(part.options?.defaults ?? {}),
				);
			// Mutate in place: games may key bindings on the state object's identity.
			state.sandbox = slice;
			for (const part of on) part.setup?.(ctx, state);
			return state;
		},
		moves(base) {
			// biome-ignore lint/suspicious/noExplicitAny: heterogeneous moves
			let current: Record<string, (ctx: any, ...args: any[]) => any> = {
				...base,
			};
			for (const part of parts) {
				if (!part.moves) continue;
				const overrides = part.moves(current);
				const next = { ...current };
				for (const [name, override] of Object.entries(overrides)) {
					const previous = current[name];
					next[name] = (ctx: Ctx, ...args: unknown[]) =>
						ctx.state.sandbox.plugins.includes(part.id)
							? override(ctx, ...args)
							: previous
								? previous(ctx, ...args)
								: invalid({ code: 'UNKNOWN_MOVE' });
				}
				current = next;
			}
			const { sandboxEdit: _reserved, ...moves } = current;
			return { ...moves, sandboxEdit } as unknown as {
				sandboxEdit: SandboxEditMove;
			};
		},
		validateArgs(move, args, next) {
			if (move !== 'sandboxEdit') return next(move, args);
			if (args.length < 1 || args.length > 2 || typeof args[0] !== 'string')
				return fail(SANDBOX_ERROR_CODES.invalidPayload);
			const entry = actions.get(args[0]);
			if (!entry)
				return fail(SANDBOX_ERROR_CODES.unknownAction, { id: args[0] });
			const parsed = parsePayload(entry.action.fields, args[1] ?? {});
			return parsed.issues
				? fail(SANDBOX_ERROR_CODES.invalidPayload)
				: undefined;
		},
		checkMove(view, move, args, next) {
			const sandboxView = view as unknown as MatchView<AnyState>;
			if (!isSandboxState(sandboxView.state)) return next(view, move, args);
			if (move === 'sandboxEdit')
				return checkEdit(sandboxView, args[0], args[1] ?? {}, {
					probe: args.length < 2,
				}) === true
					? 'allowed'
					: 'denied';
			const gated = gate(sandboxView.state.sandbox, view.playerId, move);
			if (gated !== undefined && gated !== 'step') return 'denied';
			const chain = enabled(sandboxView.state.sandbox).filter(
				(part) => part.checkMove,
			);
			const run = (
				index: number,
				v: typeof view,
				m: string,
				a: readonly unknown[],
			): MoveCheck =>
				index < chain.length
					? (chain[index].checkMove?.(v, m, a, (v2, m2, a2) =>
							run(index + 1, v2 as typeof view, m2, a2),
						) ?? 'unknown')
					: next(v, m, a);
			return run(0, view, move, args);
		},
		beforeMove(ctx, move) {
			const state = ctx.state as AnyState;
			if (!isSandboxState(state)) return;
			const gated = gate(state.sandbox, ctx.player.id, move);
			if (gated === 'step') state.sandbox.stepBudget -= 1;
			else if (gated !== undefined) return invalid(gated);
		},
		afterMove(ctx, move, args) {
			if (move === 'sandboxEdit') return;
			const state = ctx.state as AnyState;
			if (!isSandboxState(state)) return;
			for (const part of enabled(state.sandbox))
				part.afterMove?.(ctx, move, args);
		},
		view: {
			before(state) {
				const s = state as AnyState;
				if (!isSandboxState(s)) return state;
				let current = s;
				for (const part of enabled(s.sandbox))
					if (part.view?.before) current = part.view.before(current);
				return current;
			},
			after(view, ctx) {
				const state = ctx.state as AnyState;
				let current = view as unknown as AnyState;
				// Mutate in place to keep any identity-based bindings of the base view.
				current.sandbox = structuredClone(state.sandbox);
				for (const part of enabled(state.sandbox))
					if (part.view?.after)
						current = part.view.after(current, {
							state,
							playerId: ctx.playerId,
						});
				if (!isRecord((current as { sandbox?: unknown }).sandbox))
					current.sandbox = structuredClone(state.sandbox);
				return current;
			},
		},
		endIf(ctx, next) {
			const state = ctx.state as AnyState;
			if (!isSandboxState(state)) return next();
			const chain = enabled(state.sandbox).filter(
				(part) => part.endIf && part.endIf !== 'normal',
			);
			const run = (index: number): GameResult | undefined => {
				if (index >= chain.length) return next();
				const rule = chain[index].endIf;
				if (rule === 'never') return undefined;
				return typeof rule === 'function'
					? rule(ctx, () => run(index + 1))
					: run(index + 1);
			};
			return run(0);
		},
		turn: {
			freeMoves: ['sandboxEdit'],
			// OR-ed with the game's own policy by `extendGame`.
			...(relaxesTurns
				? {
						allowOutOfTurn: (move: string, { state }: { state: unknown }) =>
							isSandboxState(state) &&
							enabled(state.sandbox).some((part) =>
								part.allowOutOfTurn?.(state.sandbox, move),
							),
					}
				: {}),
		},
	});

	viewState = extended.view as typeof viewState;
	registries.set(extended, {
		parts,
		actions,
		builtinAudience: options.builtinAudience,
		enabled,
		edit: (view, id, payload, opts) => checkEdit(view, id, payload, opts),
	});
	return extended as unknown as SandboxGame<TGame, OptionsIn<TPlugin>>;
}

export interface SandboxActionDescriptor {
	id: string;
	/** Owning plugin id (`null` for built-in `sandbox:*` actions). */
	plugin: string | null;
	label: SandboxAction['label'];
	description?: SandboxAction['description'];
	group?: SandboxAction['group'];
	submit?: SandboxAction['submit'];
	behavior?: SandboxAction['behavior'];
	continuous?: boolean;
	reset?: string;
	undo?: 'checkpoint';
	audience?: string[];
	/** Field metadata, or `null` when the action uses a raw Standard Schema. */
	fields: SandboxFieldDescriptor[] | null;
	/** Editor rights + `available(view)` for the viewer. */
	available: Availability;
}

function registryOf(game: object): Registry {
	const registry = registries.get(game);
	if (!registry) throw new Error('Not a sandbox game (use createSandboxGame)');
	return registry;
}

export interface ListSandboxActionsOptions {
	/** Player the UI edits (resolves fields' `initial` values); default the viewer. */
	subject?: string | null;
	/** Filter actions by audience tag(s); always intersected with `state.sandbox.audience`. */
	audience?: string | string[] | 'all';
}

export interface ListSandboxOptionsOptions {
	/** Filter options by audience tag(s); always intersected with `state.sandbox.audience`. */
	audience?: string | string[] | 'all';
}

/**
 * Plain-data list of the actions of this match, for any UI. Actions hidden
 * by `visible(view)` are left out; fields carry resolved `choices`/`initial`.
 */
export function listSandboxActions(
	game: object,
	view: MatchView<unknown>,
	options: ListSandboxActionsOptions = {},
): SandboxActionDescriptor[] {
	const registry = registryOf(game);
	const state = view.state;
	if (!isSandboxState(state)) return [];
	const sandboxView = view as MatchView<AnyState>;
	const effectiveAudience = intersectAudience(
		options.audience,
		state.sandbox.audience,
	);
	const context = { subject: options.subject ?? view.playerId };
	const out: SandboxActionDescriptor[] = [];
	for (const [id, { action, part }] of registry.actions) {
		if (part !== null && !state.sandbox.plugins.includes(part)) continue;
		if (effectiveAudience !== 'all') {
			if (id === 'sandbox:option') {
				const hasAllowedOption = registry
					.enabled(state.sandbox)
					.some((p) =>
						Object.values(p.options?.fields ?? {}).some((field) =>
							matchesAudience(optionAudience(field), effectiveAudience),
						),
					);
				if (!hasAllowedOption) continue;
			} else if (part === null) {
				if (
					!matchesAudience(
						registry.builtinAudience?.[id as BuiltinSandboxActionId],
						effectiveAudience,
					)
				)
					continue;
			} else if (!matchesAudience(action.audience, effectiveAudience)) {
				continue;
			}
		}
		if (action.visible && !action.visible(sandboxView)) continue;
		out.push({
			id,
			plugin: part,
			label: action.label,
			...(action.description !== undefined
				? { description: action.description }
				: {}),
			...(action.group !== undefined ? { group: action.group } : {}),
			...(action.submit !== undefined ? { submit: action.submit } : {}),
			...(action.behavior ? { behavior: action.behavior } : {}),
			...(action.continuous ? { continuous: true } : {}),
			...(action.reset ? { reset: action.reset } : {}),
			...(action.undo ? { undo: action.undo } : {}),
			...(action.audience ? { audience: [...action.audience] } : {}),
			fields: describeFields(action.fields, sandboxView, context),
			available: registry.edit(sandboxView, id, undefined, {
				probe: true,
			}),
		});
	}
	return out;
}

export interface SandboxOptionDescriptor extends SandboxFieldDescriptor {
	plugin: string;
	value: unknown;
	audience?: string[];
}

/** Plugin options (runtime toggles) enabled in this match, with current values. */
export function listSandboxOptions(
	game: object,
	view: MatchView<unknown>,
	options: ListSandboxOptionsOptions = {},
): SandboxOptionDescriptor[] {
	const registry = registryOf(game);
	const state = view.state;
	if (!isSandboxState(state)) return [];
	const effectiveAudience = intersectAudience(
		options.audience,
		state.sandbox.audience,
	);
	const values = state.sandbox.options;
	return registry.enabled(state.sandbox).flatMap((part) =>
		Object.entries(part.options?.fields ?? {}).flatMap(([key, field]) => {
			const audience = optionAudience(field);
			if (!matchesAudience(audience, effectiveAudience)) return [];
			const { scope: _scope, ...rest } = field;
			return [
				{
					...structuredClone(rest),
					key,
					plugin: part.id,
					optional: false,
					...(audience ? { audience } : {}),
					value: structuredClone(values[key]),
				} as SandboxOptionDescriptor,
			];
		}),
	);
}

export interface SandboxSettingDescriptor
	extends Omit<SandboxSettingInput, 'choices'> {
	plugin: string;
	optional: boolean;
	choices?: SandboxChoice[];
}

/** Live game settings exposed by enabled plugins via `settings(view)`. */
export function listSandboxSettings(
	game: object,
	view: MatchView<unknown>,
): SandboxSettingDescriptor[] {
	const registry = registryOf(game);
	const state = view.state;
	if (!isSandboxState(state)) return [];
	const sandboxView = view as SandboxActionView<AnyState>;
	return registry.enabled(state.sandbox).flatMap((part) => {
		if (!part.settings) return [];
		return part.settings(sandboxView).map((entry) => {
			const {
				schema: _schema,
				choices,
				...rest
			} = entry as SandboxSettingInput & { schema?: unknown };
			return {
				...structuredClone(rest),
				plugin: part.id,
				optional: Boolean(entry.optional),
				...(choices ? { choices: [...structuredClone(choices)] } : {}),
			};
		});
	});
}
