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
			label: 'Pause',
			description: 'Pause every seat that is not controlled.',
			fields: { paused: { ...booleanField(), label: 'Paused' } },
			execute(ctx, { paused }) {
				ctx.state.sandbox.paused = paused;
				if (!paused) ctx.state.sandbox.stepBudget = 0;
			},
		}),
		defineSandboxAction({
			id: 'sandbox:control',
			label: 'Control seats',
			fields: {
				playerIds: {
					...targetField('player', { multiple: true, allowEmpty: true }),
					label: 'Players',
				},
			},
			execute(ctx, { playerIds }) {
				ctx.state.sandbox.controlled = [...playerIds];
			},
		}),
		defineSandboxAction({
			id: 'sandbox:takeTurn',
			label: 'Take turn',
			description: 'End the current turn and hand it to a player.',
			reset: 'turn',
			fields: {
				playerId: { ...targetField('player'), label: 'Player' },
				exclusive: {
					...booleanField(),
					label: 'Control only this seat',
					default: false,
				},
				control: {
					...booleanField(),
					label: 'Control this seat',
					description: 'Off: who plays each seat stays as it is.',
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
			label: 'Step',
			description: 'Let one paused seat make a single move.',
			fields: {},
			execute(ctx) {
				ctx.state.sandbox.stepBudget = 1;
			},
		}),
		defineSandboxAction({
			id: 'sandbox:option',
			label: 'Set option',
			fields: {
				key: { ...textField({ minLength: 1 }), label: 'Option' },
				value: { schema: anyValue, type: 'unknown', label: 'Value' },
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
			label: 'Configure',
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
