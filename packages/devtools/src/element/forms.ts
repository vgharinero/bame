import type { SandboxFieldDescriptor } from '@bame/sandbox';
import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { LabField } from '../lab.js';
import type { TabContext } from './context.js';
import { chevronsUpIcon, seatOptionLabel } from './tabs/shared.js';

export type FormField = SandboxFieldDescriptor | LabField;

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

const clampRange = (
	n: number,
	min: number | undefined,
	max: number | undefined,
) => Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? 0, n));

const roundClean = (n: number) => Number(n.toPrecision(12));

/** `[−] n [+]` number input (scales 0..1 percent fields to 0..100 for display). */
export function stepper(
	field: FormField,
	id: string,
	label: string,
	value: number | undefined,
	onChange: (value: number | undefined) => void,
	disabled: boolean,
) {
	const percentScale =
		field.unit === 'percent' && (field.max ?? 100) <= 1 ? 100 : 1;
	const min =
		field.min !== undefined ? roundClean(field.min * percentScale) : undefined;
	const max =
		field.max !== undefined ? roundClean(field.max * percentScale) : undefined;
	const step = field.step ?? (percentScale === 100 ? 5 : 1);
	const display =
		typeof value === 'number' && Number.isFinite(value)
			? roundClean(value * percentScale)
			: undefined;
	const base = display ?? min ?? 0;
	const emit = (nextDisplay: number | undefined) =>
		onChange(
			nextDisplay === undefined
				? undefined
				: percentScale === 1
					? roundClean(nextDisplay)
					: roundClean(nextDisplay / percentScale),
		);
	return html`<span class="stepper">
		<button
			type="button"
			class="ghost"
			aria-label=${`${label} −${step}`}
			?disabled=${disabled || display === undefined || base <= (min ?? Number.NEGATIVE_INFINITY)}
			@click=${() => emit(roundClean(clampRange(base - step, min, max)))}
		>
			−
		</button>
		<input
			id=${id}
			type="number"
			aria-label=${label}
			placeholder=${field.optional ? '—' : nothing}
			min=${min ?? nothing}
			max=${max ?? nothing}
			step=${field.step ?? (field.integer ? 1 : nothing)}
			?disabled=${disabled}
			.value=${live(display === undefined ? '' : String(display))}
			@input=${(e: Event) => {
				const raw = (e.currentTarget as HTMLInputElement).value;
				emit(raw === '' ? undefined : Number(raw));
			}}
		/>
		<button
			type="button"
			class="ghost"
			aria-label=${`${label} +${step}`}
			?disabled=${disabled || (display !== undefined && base >= (max ?? Number.POSITIVE_INFINITY))}
			@click=${() =>
				emit(
					roundClean(
						clampRange(
							display === undefined ? (min ?? step) : base + step,
							min,
							max,
						),
					),
				)}
		>
			+
		</button>
	</span>`;
}

/** Field options as `[value, label]` (match `choices` first, then static `options`). */
function optionsOf(ctx: TabContext, field: FormField) {
	if (field.choices)
		return field.choices.map((c) => [c.value, ctx.text(c.label)] as const);
	const rawOptions = 'options' in field ? (field.options ?? []) : [];
	const labels = 'optionLabels' in field ? field.optionLabels : undefined;
	return rawOptions.map(
		(option) => [option, ctx.text(labels?.[option] ?? option)] as const,
	);
}

/**
 * One control per field descriptor; `onChange` receives the parsed value.
 * Returns the control only (labels are laid out by the caller).
 */
export function fieldControl(
	ctx: TabContext,
	field: FormField,
	value: unknown,
	onChange: (value: unknown) => void,
	options: {
		id?: string;
		disabled?: boolean;
		action?: TemplateResult;
		fillAll?: boolean;
	} = {},
): TemplateResult {
	const label = ctx.text(field.label);
	const id = options.id ?? `bd-field-${field.key}`;
	const disabled = options.disabled ?? false;
	const players = ctx.view?.players.map((p) => p.id) ?? [];
	if (field.type === 'counts') {
		const counts = (value ?? {}) as Record<string, number>;
		const showFillAll = options.fillAll !== false;
		const allKey = `${id}:all`;
		// Looked up when handlers run, so a reset in between isn't written back.
		const allDraft = () => {
			ctx.ui.drafts[allKey] ??= {};
			return ctx.ui.drafts[allKey];
		};
		const draft = showFillAll ? allDraft() : null;
		return html`<div class="counts-wrap" id=${id}>
			<div class="counts card-counts">
				${(field.choices ?? []).map(
					(choice) =>
						html`<span class="count">
							<span class="label">${ctx.text(choice.label)}</span>
							${stepper(
								field,
								`${id}-${choice.value}`,
								ctx.text(choice.label),
								counts[choice.value] ?? field.min ?? 0,
								(n) => onChange({ ...counts, [choice.value]: n ?? 0 }),
								disabled,
							)}
						</span>`,
				)}
			</div>
			${
				showFillAll && draft
					? html`<div class="card-footer split">
							<span class="counts-fill">
								<span class="count counts-all" title=${ctx.msg('form.fillTitle')}>
									<span class="label">${ctx.msg('form.all')}</span>
									${stepper(
										field,
										`${id}-all`,
										ctx.msg('form.allTo'),
										Object.hasOwn(draft, 'n')
											? (draft.n as number | undefined)
											: (field.min ?? 0),
										(n) => {
											allDraft().n = n;
											ctx.invalidate();
										},
										disabled,
									)}
								</span>
								<button
									type="button"
									class="fill-btn"
									aria-label=${ctx.msg('form.fill')}
									title=${ctx.msg('form.fillTitle')}
									?disabled=${disabled}
									@click=${() => {
										const n = clampRange(
											Number(allDraft().n ?? field.min ?? 0),
											field.min,
											field.max,
										);
										onChange(
											Object.fromEntries(
												(field.choices ?? []).map((c) => [c.value, n]),
											),
										);
									}}
								>
									${chevronsUpIcon(14)}
								</button>
							</span>
							${options.action ?? nothing}
						</div>`
					: options.action
						? html`<div class="card-footer">${options.action}</div>`
						: nothing
			}
		</div>`;
	}
	if (field.type === 'range') {
		const min = field.min ?? 0;
		const max = field.max ?? 100;
		const numeric =
			typeof value === 'number' && Number.isFinite(value) ? value : min;
		return html`<input
			id=${id}
			type="range"
			aria-label=${label}
			min=${min}
			max=${max}
			step=${field.step ?? nothing}
			?disabled=${disabled}
			.value=${live(String(numeric))}
			@input=${(e: Event) =>
				onChange(Number((e.currentTarget as HTMLInputElement).value))}
		/>`;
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
				.value=${live(String(value ?? values[0] ?? ''))}
				@change=${(e: Event) =>
					onChange(Number((e.currentTarget as HTMLSelectElement).value))}
			>
				${values.map(
					(n) =>
						html`<option value=${n} .selected=${live(value === n)}>${n}</option>`,
				)}
			</select>`;
		}
		return html`${
			field.unit === 'percent' || field.unit === 'multiplier'
				? html`<span class="unit">${field.unit === 'percent' ? '%' : '×'}</span>`
				: nothing
		}${stepper(
			field,
			id,
			label,
			value as number | undefined,
			onChange,
			disabled,
		)}`;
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
		(field.type === 'list' && 'options' in field && Boolean(field.options)) ||
		(field.type === 'target' &&
			field.target !== 'player' &&
			'options' in field &&
			Boolean(field.options))
	) {
		const multiple = field.type === 'list' || Boolean(field.multiple);
		const selected = new Set(
			Array.isArray(value) ? value.map(String) : [String(value ?? '')],
		);
		const onChoiceChange = (e: Event) => {
			const el = e.currentTarget as HTMLSelectElement;
			onChange(
				multiple
					? [...el.selectedOptions].map((o) => o.value)
					: el.value === '' && field.optional
						? undefined
						: el.value,
			);
		};
		const choiceOptions = html`
			${
				field.optional && !multiple
					? html`<option value="" .selected=${live(value === undefined)}>—</option>`
					: nothing
			}
			${optionsOf(ctx, field).map(
				([option, text]) =>
					html`<option value=${option} .selected=${live(selected.has(option))}>
						${text}
					</option>`,
			)}
		`;
		return multiple
			? html`<select
					id=${id}
					aria-label=${label}
					multiple
					?disabled=${disabled}
					@change=${onChoiceChange}
				>
					${choiceOptions}
				</select>`
			: html`<select
					id=${id}
					aria-label=${label}
					?disabled=${disabled}
					.value=${live(String(value ?? ''))}
					@change=${onChoiceChange}
				>
					${choiceOptions}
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
							/>${seatOptionLabel(ctx, player)}</label
						>`,
				)}
			</span>`;
		}
		return html`<select
			id=${id}
			aria-label=${label}
			?disabled=${disabled}
			.value=${live(String(value ?? ''))}
			@change=${(e: Event) => {
				const v = (e.currentTarget as HTMLSelectElement).value;
				onChange(v === '' ? undefined : v);
			}}
		>
			${
				field.optional
					? html`<option value="" .selected=${live(!value)}>${ctx.msg('form.me')}</option>`
					: nothing
			}
			${players.map(
				(player) =>
					html`<option value=${player} .selected=${live(value === player)}>
						${seatOptionLabel(ctx, player)}
					</option>`,
			)}
		</select>`;
	}
	if (field.type === 'list') {
		const rawKey = `list:${id}`;
		const numeric = field.meta?.itemType === 'number';
		const serialized = Array.isArray(value) ? JSON.stringify(value) : '[]';
		const formatted = Array.isArray(value) ? value.join(', ') : '';
		const parseList = (raw: string): unknown[] => {
			const trimmed = raw.trim();
			if (!trimmed) return [];
			if (trimmed.startsWith('[')) {
				const parsed = parseJson(trimmed);
				if (Array.isArray(parsed)) return parsed;
			}
			return trimmed
				.split(',')
				.map((item) => item.trim())
				.filter(Boolean)
				.map((token) => (numeric ? Number(token) : token));
		};
		const prev = ctx.ui.drafts[rawKey] as
			| { baseline?: string; raw?: string }
			| undefined;
		const matchesPrev =
			prev?.raw !== undefined &&
			JSON.stringify(parseList(prev.raw)) === serialized;
		if (!prev || (prev.baseline !== serialized && !matchesPrev))
			ctx.ui.drafts[rawKey] = { baseline: serialized, raw: formatted };
		const draft = ctx.ui.drafts[rawKey] as { baseline: string; raw: string };
		return html`<input
			id=${id}
			class=${numeric ? 'num-list' : nothing}
			type="text"
			aria-label=${label}
			?disabled=${disabled}
			placeholder=${numeric ? '7, 11' : ctx.msg('form.json')}
			.value=${live(draft.raw)}
			@input=${(e: Event) => {
				const raw = (e.currentTarget as HTMLInputElement).value;
				const parsed = parseList(raw);
				ctx.ui.drafts[rawKey] = {
					baseline: JSON.stringify(parsed),
					raw,
				};
				onChange(parsed);
			}}
		/>`;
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
