import type { SandboxFieldDescriptor } from '@bame/sandbox';
import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from './context.js';

/** Fields the board fills in (non-player targets). */
export const isPickField = (field: SandboxFieldDescriptor) =>
	field.type === 'target' && Boolean(field.target) && field.target !== 'player';

export function initialValue(
	field: SandboxFieldDescriptor,
	viewer: string | null,
): unknown {
	if (Object.hasOwn(field, 'default')) return structuredClone(field.default);
	if (field.optional) return undefined;
	switch (field.type) {
		case 'number':
			return field.min ?? 0;
		case 'boolean':
			return false;
		case 'choice':
			return field.options?.[0] ?? '';
		case 'list':
			return [];
		case 'target':
			return field.target === 'player'
				? field.multiple
					? viewer
						? [viewer]
						: []
					: (viewer ?? '')
				: '';
		case 'text':
			return '';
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

/** One input per field descriptor type; `onChange` receives the parsed value. */
export function fieldInput(
	ctx: TabContext,
	field: SandboxFieldDescriptor,
	value: unknown,
	onChange: (value: unknown) => void,
): TemplateResult {
	const label = ctx.t(field.label);
	const id = `bd-field-${field.key}`;
	const players = ctx.view?.players.map((p) => p.id) ?? [];
	let input: TemplateResult;
	if (field.type === 'number')
		input = html`<input
			id=${id}
			type="number"
			min=${field.min ?? nothing}
			max=${field.max ?? nothing}
			step=${field.step ?? (field.integer ? 1 : nothing)}
			.value=${live(value === undefined ? '' : String(value))}
			@input=${(e: Event) => {
				const raw = (e.currentTarget as HTMLInputElement).value;
				onChange(raw === '' ? undefined : Number(raw));
			}}
		/>`;
	else if (field.type === 'boolean')
		input = html`<input
			id=${id}
			type="checkbox"
			role="switch"
			.checked=${live(Boolean(value))}
			@change=${(e: Event) =>
				onChange((e.currentTarget as HTMLInputElement).checked)}
		/>`;
	else if (field.type === 'choice' || field.type === 'list') {
		const multiple = field.type === 'list';
		const selected = new Set(
			Array.isArray(value) ? value.map(String) : [String(value ?? '')],
		);
		input = html`<select
			id=${id}
			?multiple=${multiple}
			@change=${(e: Event) => {
				const el = e.currentTarget as HTMLSelectElement;
				onChange(
					multiple ? [...el.selectedOptions].map((o) => o.value) : el.value,
				);
			}}
		>
			${(field.options ?? []).map(
				(option) =>
					html`<option value=${option} ?selected=${selected.has(option)}>
						${ctx.t(field.optionLabels?.[option] ?? option)}
					</option>`,
			)}
		</select>`;
	} else if (field.type === 'target' && field.target === 'player') {
		if (field.multiple) {
			const chosen = new Set(Array.isArray(value) ? value : []);
			input = html`<span class="seats-pick" id=${id}>
				${players.map(
					(player) =>
						html`<label class="check"
							><input
								type="checkbox"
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
		} else
			input = html`<select
				id=${id}
				@change=${(e: Event) => {
					const v = (e.currentTarget as HTMLSelectElement).value;
					onChange(v === '' ? undefined : v);
				}}
			>
				${
					field.optional
						? html`<option value="" ?selected=${!value}>(me)</option>`
						: nothing
				}
				${players.map(
					(player) =>
						html`<option value=${player} ?selected=${value === player}>
							${ctx.seatName(player)}
						</option>`,
				)}
			</select>`;
	} else if (field.type === 'text' || field.type === 'target')
		input = html`<input
			id=${id}
			type="text"
			placeholder=${field.type === 'target' ? (field.target ?? 'id') : nothing}
			.value=${live(value === undefined ? '' : String(value))}
			@input=${(e: Event) => {
				const v = (e.currentTarget as HTMLInputElement).value;
				onChange(v === '' && field.optional ? undefined : v);
			}}
		/>`;
	else
		input = html`<input
			id=${id}
			class="mono"
			type="text"
			placeholder="JSON"
			.value=${live(value === undefined || value === null ? '' : JSON.stringify(value))}
			@input=${(e: Event) =>
				onChange(parseJson((e.currentTarget as HTMLInputElement).value))}
		/>`;
	return html`<label class="field" for=${id}
			><span class="label">${label}</span></label
		>${input}`;
}

/** Drop `undefined` so optional fields are omitted from the payload. */
export function payloadOf(draft: Record<string, unknown>) {
	return Object.fromEntries(
		Object.entries(draft).filter(([, v]) => v !== undefined),
	);
}
