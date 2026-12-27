import {
	booleanField,
	createStandardSchema,
	safeParseSchema,
	targetField,
	textField,
} from '@bame/core/patterns';
import {
	defineSandboxAction,
	SANDBOX_ERROR_CODES,
	type SandboxAction,
	type SandboxPluginDefinition,
	type SandboxSlice,
} from './define.js';
import { sandboxText } from './messages.js';

const anyValue = createStandardSchema<unknown, unknown>((value) => ({ value }));
const anyObject = createStandardSchema<
	Record<string, unknown>,
	Record<string, unknown>
>((value) =>
	typeof value === 'object' && value !== null && !Array.isArray(value)
		? { value: value as Record<string, unknown> }
		: { issues: [{ message: 'Expected an object' }] },
);

export interface BuiltinRuntime {
	/** Plugins enabled for the match described by `sandbox`. */
	enabledParts(
		sandbox: SandboxSlice,
		// biome-ignore lint/suspicious/noExplicitAny: heterogeneous plugins
	): readonly SandboxPluginDefinition<any, any, any, any>[];
}

function optionField(
	runtime: BuiltinRuntime,
	sandbox: SandboxSlice,
	key: string,
) {
	for (const part of runtime.enabledParts(sandbox)) {
		const entries = part.options?.entries;
		if (entries && Object.hasOwn(entries, key)) return entries[key];
	}
	return undefined;
}

/** Built-in `sandbox:*` actions, all reached through the `sandboxEdit` move. */
export function builtinActions(runtime: BuiltinRuntime): SandboxAction[] {
	const configurer = (sandbox: SandboxSlice) =>
		runtime.enabledParts(sandbox).find((part) => part.configure);
	return [
		defineSandboxAction({
			id: 'sandbox:pause',
			label: sandboxText('pause.label'),
			description: sandboxText('pause.description'),
			fields: {
				paused: { ...booleanField(), label: sandboxText('pause.paused') },
			},
			execute(ctx, { paused }) {
				ctx.state.sandbox.paused = paused;
				if (!paused) ctx.state.sandbox.stepBudget = 0;
			},
		}),
		defineSandboxAction({
			id: 'sandbox:control',
			label: sandboxText('control.label'),
			fields: {
				playerIds: {
					...targetField('player', { multiple: true, allowEmpty: true }),
					label: sandboxText('control.players'),
				},
			},
			execute(ctx, { playerIds }) {
				ctx.state.sandbox.controlled = [...playerIds];
			},
		}),
		defineSandboxAction({
			id: 'sandbox:takeTurn',
			label: sandboxText('takeTurn.label'),
			description: sandboxText('takeTurn.description'),
			reset: 'turn',
			fields: {
				playerId: {
					...targetField('player'),
					label: sandboxText('takeTurn.player'),
				},
				exclusive: {
					...booleanField(),
					label: sandboxText('takeTurn.exclusive'),
					default: false,
				},
				control: {
					...booleanField(),
					label: sandboxText('takeTurn.control'),
					description: sandboxText('takeTurn.controlHint'),
					default: true,
				},
			},
			execute(ctx, { playerId, exclusive, control }) {
				const { sandbox } = ctx.state;
				if (exclusive) sandbox.controlled = [playerId];
				else if (control && !sandbox.controlled.includes(playerId))
					sandbox.controlled = [...sandbox.controlled, playerId];
				return ctx.endTurn(playerId);
			},
		}),
		defineSandboxAction({
			id: 'sandbox:step',
			label: sandboxText('step.label'),
			description: sandboxText('step.description'),
			fields: {},
			execute(ctx) {
				ctx.state.sandbox.stepBudget = 1;
			},
		}),
		defineSandboxAction({
			id: 'sandbox:option',
			label: sandboxText('option.label'),
			undo: 'checkpoint',
			fields: {
				key: {
					...textField({ minLength: 1 }),
					label: sandboxText('option.key'),
				},
				value: {
					schema: anyValue,
					type: 'unknown',
					label: sandboxText('option.value'),
				},
			},
			canPerform(view, { key, value }) {
				const schema = optionField(runtime, view.state.sandbox, key);
				if (!schema)
					return {
						code: SANDBOX_ERROR_CODES.invalidPayload,
						params: { field: 'key' },
					};
				return safeParseSchema(schema, value).issues
					? {
							code: SANDBOX_ERROR_CODES.invalidPayload,
							params: { field: 'value' },
						}
					: true;
			},
			execute(ctx, { key, value }) {
				const schema = optionField(runtime, ctx.state.sandbox, key);
				const parsed = schema && safeParseSchema(schema, value);
				if (!parsed || parsed.issues)
					return ctx.invalid({ code: SANDBOX_ERROR_CODES.invalidPayload });
				ctx.state.sandbox.options[key] = parsed.value;
			},
		}),
		defineSandboxAction({
			id: 'sandbox:configure',
			label: sandboxText('configure.label'),
			fields: anyObject,
			available: (view) =>
				configurer(view.state.sandbox)
					? true
					: { code: SANDBOX_ERROR_CODES.unavailable },
			execute(ctx, patch) {
				const part = configurer(ctx.state.sandbox);
				if (!part?.configure)
					return ctx.invalid({ code: SANDBOX_ERROR_CODES.unavailable });
				return part.configure(ctx, patch);
			},
		}),
	];
}
