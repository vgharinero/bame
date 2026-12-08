import {
	listSandboxOptions,
	type SandboxOptionDescriptor,
} from '@bame/sandbox';
import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from '../context.js';
import { fieldControl } from '../forms.js';
import { reasonLine, section } from './shared.js';

function options(ctx: TabContext): SandboxOptionDescriptor[] {
	const game = ctx.host.sandbox?.game;
	if (!game || !ctx.view) return [];
	try {
		return listSandboxOptions(game, ctx.view);
	} catch {
		return [];
	}
}

function option(ctx: TabContext, descriptor: SandboxOptionDescriptor) {
	const disabled = ctx.pending || ctx.availability('sandbox:option') !== true;
	const label = ctx.text(descriptor.label);
	const set = (value: unknown) =>
		ctx.edit('sandbox:option', { key: descriptor.key, value }, () => {});
	const hint = descriptor.description
		? html`<div class="hint muted">${ctx.text(descriptor.description)}</div>`
		: nothing;
	if (descriptor.type === 'boolean')
		return html`<div class="option" data-option=${descriptor.key}>
			<label class="switch">
				<input
					type="checkbox"
					role="switch"
					.checked=${live(Boolean(descriptor.value))}
					?disabled=${disabled}
					@change=${(e: Event) => set((e.currentTarget as HTMLInputElement).checked)}
				/>${label}
			</label>
			${hint}
		</div>`;
	const key = `option:${descriptor.key}`;
	ctx.ui.drafts[key] ??= { value: descriptor.value };
	const draft = ctx.ui.drafts[key];
	return html`<div class="option" data-option=${descriptor.key}>
		<div class="row">
			<span class="label">${label}</span>
			${fieldControl(
				ctx,
				descriptor,
				draft.value,
				(value) => {
					draft.value = value;
					ctx.invalidate();
				},
				{ id: `bd-option-${descriptor.key}`, disabled },
			)}
			<button type="button" ?disabled=${disabled} @click=${() => set(draft.value)}>
				${ctx.msg('rules.set')}
			</button>
		</div>
		${hint}
	</div>`;
}

export function rulesTab(ctx: TabContext, hasSlot: boolean) {
	const list = options(ctx);
	return html`${
		list.length
			? section(
					ctx,
					{
						key: 'rules:sandbox',
						title: ctx.msg('rules.sandbox'),
						hint: ctx.msg('rules.sandboxHint'),
					},
					() =>
						html`${list.map((descriptor) => option(ctx, descriptor))}
						${reasonLine(ctx, ctx.availability('sandbox:option'))}`,
				)
			: nothing
	}
		${
			hasSlot
				? section(
						ctx,
						{
							key: 'rules:game',
							title: ctx.msg('rules.game'),
							className: 'slotted',
						},
						() => html`<slot name="rules"></slot>`,
					)
				: nothing
		}`;
}
