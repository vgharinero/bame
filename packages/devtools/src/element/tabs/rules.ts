import {
	listSandboxOptions,
	type SandboxOptionDescriptor,
} from '@bame/sandbox';
import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from '../context.js';
import { fieldInput } from '../forms.js';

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
	const set = (value: unknown) =>
		ctx.edit('sandbox:option', { key: descriptor.key, value });
	if (descriptor.type === 'boolean')
		return html`<label class="switch">
			<input
				type="checkbox"
				role="switch"
				.checked=${live(Boolean(descriptor.value))}
				?disabled=${disabled}
				@change=${(e: Event) => set((e.currentTarget as HTMLInputElement).checked)}
			/>${ctx.t(descriptor.label)}
		</label>`;
	const key = `option:${descriptor.key}`;
	ctx.ui.drafts[key] ??= { value: descriptor.value };
	const draft = ctx.ui.drafts[key];
	return html`<div class="row">
		${fieldInput(ctx, descriptor, draft.value, (value) => {
			draft.value = value;
			ctx.invalidate();
		})}
		<button type="button" ?disabled=${disabled} @click=${() => set(draft.value)}>
			Set
		</button>
	</div>`;
}

export function rulesTab(ctx: TabContext, hasSlot: boolean) {
	const { sandbox } = ctx;
	const groups = new Map<string, SandboxOptionDescriptor[]>();
	for (const descriptor of options(ctx))
		groups.set(descriptor.plugin, [
			...(groups.get(descriptor.plugin) ?? []),
			descriptor,
		]);
	return html`${
		sandbox
			? html`<section class="group">
					<h3>sandbox</h3>
					<label class="switch">
						<input
							type="checkbox"
							role="switch"
							.checked=${live(sandbox.paused)}
							?disabled=${ctx.pending || ctx.availability('sandbox:pause') !== true}
							@change=${(e: Event) =>
								ctx.edit('sandbox:pause', {
									paused: (e.currentTarget as HTMLInputElement).checked,
								})}
						/>Paused
					</label>
				</section>`
			: nothing
	}
		${[...groups].map(
			([plugin, list]) =>
				html`<section class="group">
					<h3>${plugin}</h3>
					${list.map((descriptor) => option(ctx, descriptor))}
				</section>`,
		)}
		${
			hasSlot
				? html`<section class="group slotted">
						<h3>game settings</h3>
						<slot name="rules"></slot>
					</section>`
				: nothing
		}`;
}
