import type { SandboxFieldDescriptor } from '@bame/sandbox';
import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from './context.js';

/** Fields the board fills in (non-player targets). */
export const isPickField = (field: SandboxFieldDescriptor) =>
	field.type === 'target' && Boolean(field.target) && field.target !== 'player';

/** Number fields with few values render as a select (e.g. a die: 1–6). */
const SMALL_RANGE = 12;

/**
 * A field's starting value. Player targets default to `player` (the Edit tab's
 * subject), so a form for another seat never starts on the viewer.
 */
export function initialValue(
	field: SandboxFieldDescriptor,
	player: string | null,
): unknown {
	if (Object.hasOwn(field, 'initial')) return structuredClone(field.initial);
	if (Object.hasOwn(field, 'default')) return structuredClone(field.default);
	if (field.optional) return undefined;
	switch (field.type) {
		case 'number':
			return field.min ?? 0;
		case 'boolean':
			return false;
		case 'choice':
			return field.choices?.[0]?.value ?? field.options?.[0] ?? '';
		case 'list':
			return [];
		case 'counts':
			return Object.fromEntries(
				(field.choices ?? []).map((c) => [c.value, field.min ?? 0]),
			);
		case 'target':
			return field.target === 'player'
				? field.multiple
					? player
						? [player]
						: []
					: (player ?? '')
				: (field.choices?.[0]?.value ?? '');
		case 'text':
			return field.choices?.[0]?.value ?? '';
		default:
			return null;
	}
}

const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
};

const clamp = (field: SandboxFieldDescriptor, n: number) =>
	Math.min(field.max ?? Number.POSITIVE_INFINITY, Math.max(field.min ?? 0, n));

/** `[−] n [+]` number input. */
function stepper(
	field: SandboxFieldDescriptor,
	id: string,
	label: string,
	value: number | undefined,
	onChange: (value: number | undefined) => void,
	disabled: boolean,
) {
	const n = value ?? field.min ?? 0;
	return html`<span class="stepper">
		<button
			type="button"
			class="ghost"
			aria-label=${`${label} −1`}
			?disabled=${disabled || n <= (field.min ?? Number.NEGATIVE_INFINITY)}
			@click=${() => onChange(clamp(field, n - 1))}
		>
			−
		</button>
		<input
			id=${id}
			type="number"
			aria-label=${label}
			min=${field.min ?? nothing}
			max=${field.max ?? nothing}
			step=${field.step ?? (field.integer ? 1 : nothing)}
			?disabled=${disabled}
			.value=${live(value === undefined ? '' : String(value))}
			@input=${(e: Event) => {
				const raw = (e.currentTarget as HTMLInputElement).value;
				onChange(raw === '' ? undefined : Number(raw));
			}}
		/>
		<button
			type="button"
			class="ghost"
			aria-label=${`${label} +1`}
			?disabled=${disabled || n >= (field.max ?? Number.POSITIVE_INFINITY)}
			@click=${() => onChange(clamp(field, n + 1))}
		>
			+
		</button>
	</span>`;
}

/** Field options as `[value, label]` (match `choices` first, then static `options`). */
function optionsOf(ctx: TabContext, field: SandboxFieldDescriptor) {
	if (field.choices)
		return field.choices.map((c) => [c.value, ctx.text(c.label)] as const);
	return (field.options ?? []).map(
		(option) =>
			[option, ctx.text(field.optionLabels?.[option] ?? option)] as const,
	);
}

/**
 * One control per field descriptor; `onChange` receives the parsed value.
 * Returns the control only (labels are laid out by the caller).
 */
export function fieldControl(
	ctx: TabContext,
	field: SandboxFieldDescriptor,
	value: unknown,
	onChange: (value: unknown) => void,
	options: { id?: string; disabled?: boolean } = {},
): TemplateResult {
	const label = ctx.text(field.label);
	const id = options.id ?? `bd-field-${field.key}`;
	const disabled = options.disabled ?? false;
	const players = ctx.view?.players.map((p) => p.id) ?? [];
	if (field.type === 'counts') {
		const counts = (value ?? {}) as Record<string, number>;
		const allKey = `${id}:all`;
		// Looked up when handlers run, so a reset in between isn't written back.
		const allDraft = () => {
			ctx.ui.drafts[allKey] ??= {};
			return ctx.ui.drafts[allKey];
		};
		const draft = allDraft();
		return html`<div class="counts" id=${id}>
			${(field.choices ?? []).map(
				(choice) =>
					html`<span class="count">
						<span class="label">${ctx.text(choice.label)}</span>
						${stepper(
							field,
							`${id}-${choice.value}`,
							ctx.text(choice.label),
							counts[choice.value],
							(n) => onChange({ ...counts, [choice.value]: n ?? 0 }),
							disabled,
						)}
					</span>`,
			)}
			<span class="count all">
				<span class="label">${ctx.msg('form.all')}</span>
				<span class="row">
					<input
						type="number"
						aria-label=${ctx.msg('form.allTo')}
						min=${field.min ?? nothing}
						max=${field.max ?? nothing}
						?disabled=${disabled}
						.value=${live(draft.n === undefined ? '' : String(draft.n))}
						@input=${(e: Event) => {
							const raw = (e.currentTarget as HTMLInputElement).value;
							allDraft().n = raw === '' ? undefined : Number(raw);
						}}
					/>
					<button
						type="button"
						?disabled=${disabled}
						@click=${() => {
							const n = clamp(field, Number(allDraft().n ?? 0));
							onChange(
								Object.fromEntries(
									(field.choices ?? []).map((c) => [c.value, n]),
								),
							);
						}}
					>
						${ctx.msg('form.fill')}
					</button>
				</span>
			</span>
		</div>`;
	}
	if (field.type === 'number') {
		const range =
			field.min !== undefined && field.max !== undefined
				? field.max - field.min
				: Number.POSITIVE_INFINITY;
		if (range < SMALL_RANGE && (field.integer || field.step === undefined)) {
			const values = Array.from(
				{ length: range + 1 },
				(_, i) => (field.min as number) + i,
			);
			return html`<select
				id=${id}
				class="narrow"
				aria-label=${label}
				?disabled=${disabled}
				@change=${(e: Event) =>
					onChange(Number((e.currentTarget as HTMLSelectElement).value))}
			>
				${values.map(
					(n) =>
						html`<option value=${n} ?selected=${value === n}>${n}</option>`,
				)}
			</select>`;
		}
		return stepper(
			field,
			id,
			label,
			value as number | undefined,
			onChange,
			disabled,
		);
	}
	if (field.type === 'boolean')
		return html`<input
			id=${id}
			type="checkbox"
			role="switch"
			aria-label=${label}
			?disabled=${disabled}
			.checked=${live(Boolean(value))}
			@change=${(e: Event) =>
				onChange((e.currentTarget as HTMLInputElement).checked)}
		/>`;
	if (
		field.choices ||
		field.type === 'choice' ||
		field.type === 'list' ||
		(field.type === 'target' && field.target !== 'player' && field.options)
	) {
		const multiple = field.type === 'list' || Boolean(field.multiple);
		const selected = new Set(
			Array.isArray(value) ? value.map(String) : [String(value ?? '')],
		);
		return html`<select
			id=${id}
			aria-label=${label}
			?multiple=${multiple}
			?disabled=${disabled}
			@change=${(e: Event) => {
				const el = e.currentTarget as HTMLSelectElement;
				onChange(
					multiple
						? [...el.selectedOptions].map((o) => o.value)
						: el.value === '' && field.optional
							? undefined
							: el.value,
				);
			}}
		>
			${
				field.optional && !multiple
					? html`<option value="" ?selected=${value === undefined}>—</option>`
					: nothing
			}
			${optionsOf(ctx, field).map(
				([option, text]) =>
					html`<option value=${option} ?selected=${selected.has(option)}>
						${text}
					</option>`,
			)}
		</select>`;
	}
	if (field.type === 'target' && field.target === 'player') {
		if (field.multiple) {
			const chosen = new Set(Array.isArray(value) ? value : []);
			return html`<span class="seats-pick" id=${id}>
				${players.map(
					(player) =>
						html`<label class="check"
							><input
								type="checkbox"
								?disabled=${disabled}
								.checked=${live(chosen.has(player))}
								@change=${(e: Event) => {
									const on = (e.currentTarget as HTMLInputElement).checked;
									onChange(
										players.filter((p) => (p === player ? on : chosen.has(p))),
									);
								}}
							/>${ctx.seatName(player)}</label
						>`,
				)}
			</span>`;
		}
		return html`<select
			id=${id}
			aria-label=${label}
			?disabled=${disabled}
			@change=${(e: Event) => {
				const v = (e.currentTarget as HTMLSelectElement).value;
				onChange(v === '' ? undefined : v);
			}}
		>
			${
				field.optional
					? html`<option value="" ?selected=${!value}>${ctx.msg('form.me')}</option>`
					: nothing
			}
			${players.map(
				(player) =>
					html`<option value=${player} ?selected=${value === player}>
						${ctx.seatName(player)}
					</option>`,
			)}
		</select>`;
	}
	if (field.type === 'text' || field.type === 'target')
		return html`<input
			id=${id}
			type="text"
			aria-label=${label}
			?disabled=${disabled}
			placeholder=${field.type === 'target' ? (field.target ?? 'id') : nothing}
			.value=${live(value === undefined ? '' : String(value))}
			@input=${(e: Event) => {
				const v = (e.currentTarget as HTMLInputElement).value;
				onChange(v === '' && field.optional ? undefined : v);
			}}
		/>`;
	return html`<input
		id=${id}
		class="mono"
		type="text"
		aria-label=${label}
		?disabled=${disabled}
		placeholder=${ctx.msg('form.json')}
		.value=${live(value === undefined || value === null ? '' : JSON.stringify(value))}
		@input=${(e: Event) =>
			onChange(parseJson((e.currentTarget as HTMLInputElement).value))}
	/>`;
}

/** A labelled field (label cell + control cell, for `.grid` layouts). */
export function fieldInput(
	ctx: TabContext,
	field: SandboxFieldDescriptor,
	value: unknown,
	onChange: (value: unknown) => void,
	options: { id?: string; disabled?: boolean } = {},
): TemplateResult {
	const id = options.id ?? `bd-field-${field.key}`;
	return html`<label class="field" for=${id}
			><span class="label">${ctx.text(field.label)}</span></label
		>${fieldControl(ctx, field, value, onChange, { ...options, id })}`;
}

/** Drop `undefined` so optional fields are omitted from the payload. */
export function payloadOf(draft: Record<string, unknown>) {
	return Object.fromEntries(
		Object.entries(draft).filter(([, v]) => v !== undefined),
	);
}
