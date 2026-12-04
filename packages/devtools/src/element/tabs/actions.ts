import type { SandboxActionDescriptor } from '@bame/sandbox';
import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from '../context.js';
import { fieldInput, initialValue, isPickField, payloadOf } from '../forms.js';
import { errorLine } from './shared.js';

const JSON_DRAFT = '__json';

export const isPickAction = (action: SandboxActionDescriptor) =>
	Boolean(action.fields?.some(isPickField));

function draftFor(ctx: TabContext, action: SandboxActionDescriptor) {
	let draft = ctx.ui.drafts[action.id];
	if (!draft) {
		draft = {};
		if (action.fields === null) draft[JSON_DRAFT] = '{}';
		else
			for (const field of action.fields)
				draft[field.key] = initialValue(field, ctx.host.view.playerId());
		ctx.ui.drafts[action.id] = draft;
	}
	return draft;
}

function form(ctx: TabContext, action: SandboxActionDescriptor) {
	const draft = draftFor(ctx, action);
	const set = (key: string) => (value: unknown) => {
		draft[key] = value;
		ctx.invalidate();
	};
	const apply = () => {
		let payload: unknown;
		if (action.fields === null)
			try {
				payload = JSON.parse(String(draft[JSON_DRAFT] ?? '{}'));
			} catch {
				ctx.run(action.id, () => Promise.reject(new Error('INVALID_JSON')));
				return;
			}
		else payload = payloadOf(draft);
		ctx.edit(action.id, payload);
	};
	return html`<form
		class="form"
		aria-label=${ctx.t(action.label)}
		@submit=${(e: Event) => {
			e.preventDefault();
			apply();
		}}
	>
		<div class="form-title">${ctx.t(action.label)}</div>
		${
			action.description
				? html`<div class="muted">${ctx.t(action.description)}</div>`
				: nothing
		}
		<div class="grid">
			${
				action.fields === null
					? html`<label class="field" for="bd-json"
								><span class="label">Payload</span></label
							><textarea
								id="bd-json"
								class="mono"
								rows="4"
								.value=${live(String(draft[JSON_DRAFT] ?? ''))}
								@input=${(e: Event) =>
									set(JSON_DRAFT)(
										(e.currentTarget as HTMLTextAreaElement).value,
									)}
							></textarea>`
					: action.fields.map((field) =>
							fieldInput(ctx, field, draft[field.key], set(field.key)),
						)
			}
		</div>
		<div class="row end">
			<button type="submit" class="primary" ?disabled=${ctx.pending}>
				Apply
			</button>
		</div>
		${ctx.error?.action === action.id ? errorLine(ctx) : nothing}
	</form>`;
}

function actionButton(ctx: TabContext, action: SandboxActionDescriptor) {
	const available = ctx.availability(action.id);
	const pick = isPickAction(action);
	const immediate =
		!pick && action.fields !== null && action.fields.length === 0;
	const expanded = ctx.ui.expanded === action.id;
	return html`<button
		type="button"
		class=${`action${expanded ? ' active' : ''}`}
		?disabled=${available !== true || ctx.pending}
		title=${available === true ? action.id : `${action.id} — ${available}`}
		aria-expanded=${pick || immediate ? nothing : String(expanded)}
		@click=${() => {
			if (pick) ctx.store.pick(action.id);
			else if (immediate) ctx.edit(action.id, {});
			else {
				ctx.ui.expanded = expanded ? null : action.id;
				ctx.invalidate();
			}
		}}
	>
		${ctx.t(action.label)}${pick ? ' ⌖' : immediate ? '' : ' ▸'}
	</button>`;
}

export function actionsTab(ctx: TabContext) {
	const filter = ctx.ui.filter.trim().toLowerCase();
	const matches = ctx.actions.filter(
		(action) =>
			!filter ||
			action.id.toLowerCase().includes(filter) ||
			ctx.t(action.label).toLowerCase().includes(filter),
	);
	const groups = new Map<string, SandboxActionDescriptor[]>();
	for (const action of matches) {
		// Ids are namespaced (`risk:set-armies`); fall back to the plugin.
		const colon = action.id.indexOf(':');
		const group =
			colon > 0 ? action.id.slice(0, colon) : (action.plugin ?? 'sandbox');
		groups.set(group, [...(groups.get(group) ?? []), action]);
	}
	return html`<input
			class="filter"
			type="search"
			placeholder="Filter actions…"
			aria-label="Filter actions"
			.value=${live(ctx.ui.filter)}
			@input=${(e: Event) => {
				ctx.ui.filter = (e.currentTarget as HTMLInputElement).value;
				ctx.invalidate();
			}}
		/>
		${
			groups.size === 0
				? html`<div class="empty">No actions match.</div>`
				: [...groups].map(([group, actions]) => {
						const open = actions.find((a) => a.id === ctx.ui.expanded);
						return html`<section class="group">
							<h3>${group}</h3>
							<div class="actions">
								${actions.map((action) => actionButton(ctx, action))}
							</div>
							${open ? form(ctx, open) : nothing}
						</section>`;
					})
		}`;
}
