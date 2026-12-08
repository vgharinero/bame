import type { Text } from '@bame/core/patterns';
import type {
	SandboxActionDescriptor,
	SandboxFieldDescriptor,
} from '@bame/sandbox';
import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from '../context.js';
import {
	fieldControl,
	initialValue,
	isPickField,
	payloadOf,
} from '../forms.js';

import { reasonLine, section } from './shared.js';

const JSON_DRAFT = '__json';

/** A stable id for a `Text` (its key, namespaced): the same in every language. */
const textKey = (text: Text) =>
	typeof text === 'string'
		? text
		: `${text.ns ? `${text.ns}:` : ''}${text.key}`;

export const isPickAction = (action: SandboxActionDescriptor) =>
	Boolean(action.fields?.some(isPickField));

/** Fields the panel's player picker fills (`subject: true`). */
const isSubjectField = (field: SandboxFieldDescriptor) =>
	Boolean(field.subject) &&
	field.type === 'target' &&
	field.target === 'player' &&
	!field.multiple;

/** The player the Edit tab targets: the picked one, else the current player. */
export function editSubject(ctx: {
	ui: TabContext['ui'];
	view: TabContext['view'];
}): string | null {
	const { ui, view } = ctx;
	if (!view) return null;
	if (ui.subject && view.players.some((p) => p.id === ui.subject))
		return ui.subject;
	return view.turn.currentPlayerId ?? view.players[0]?.id ?? null;
}

/** DOM id prefix of an action's field controls (also keys their helper drafts). */
const fieldIdPrefix = (actionId: string) =>
	`bd-${actionId.replace(/[^A-Za-z0-9_-]/g, '-')}-`;

/**
 * Point the Edit tab at another player. Values the user typed for the previous
 * player are dropped: every field follows the new player's match state again,
 * and drafts of actions that target the subject are discarded.
 */
export function setEditSubject(ctx: TabContext, subject: string | null) {
	const { ui } = ctx;
	if (subject === ui.subject) return;
	ui.subject = subject;
	ui.touched = {};
	for (const action of ctx.actions) {
		if (!action.fields?.some(isSubjectField)) continue;
		delete ui.drafts[action.id];
		const prefix = fieldIdPrefix(action.id);
		for (const key of Object.keys(ui.drafts))
			if (key.startsWith(prefix)) delete ui.drafts[key];
	}
	ctx.invalidate();
}

/**
 * The live draft and touched set of an action. Handlers look them up when they
 * run (not at render), so a reset in between (new player, new match) is never
 * written back through a stale object.
 */
const draftOf = (ctx: TabContext, actionId: string) => {
	ctx.ui.drafts[actionId] ??= {};
	return ctx.ui.drafts[actionId];
};
const touchedOf = (ctx: TabContext, actionId: string) => {
	ctx.ui.touched[actionId] ??= new Set();
	return ctx.ui.touched[actionId];
};

/** Current form values: touched fields keep the user's value, others follow the match. */
function valuesOf(ctx: TabContext, action: SandboxActionDescriptor) {
	const draft = draftOf(ctx, action.id);
	const touched = touchedOf(ctx, action.id);
	// Defaults that name a player name the Edit tab's player, not the viewer.
	const subject = editSubject(ctx);
	const values: Record<string, unknown> = {};
	if (action.fields === null) {
		draft[JSON_DRAFT] ??= '{}';
		return { draft, values };
	}
	for (const field of action.fields) {
		if (isSubjectField(field) || isPickField(field)) continue;
		values[field.key] = touched.has(field.key)
			? draft[field.key]
			: initialValue(field, subject);
	}
	return { draft, values };
}

function actionRow(
	ctx: TabContext,
	action: SandboxActionDescriptor,
	subject: string | null,
) {
	const available = ctx.availability(action.id);
	const disabled = ctx.pending || available !== true;
	const label = ctx.text(action.label);
	const submitLabel = action.submit
		? ctx.text(action.submit)
		: ctx.msg('edit.apply');
	if (isPickAction(action))
		return html`<div class="action-row" data-action=${action.id}>
				<span class="action-label">${label}</span>
				<span class="controls"></span>
				<button
					type="button"
					class="primary"
					?disabled=${disabled}
					@click=${() => ctx.store.pick(action.id)}
				>
					${ctx.msg('edit.pick')}
				</button>
			</div>
			${reasonLine(ctx, available)}`;
	const { draft, values } = valuesOf(ctx, action);
	const fields = (action.fields ?? []).filter(
		(f) => !isSubjectField(f) && !isPickField(f),
	);
	const subjectField = action.fields?.find(isSubjectField);
	const set = (key: string) => (value: unknown) => {
		draftOf(ctx, action.id)[key] = value;
		touchedOf(ctx, action.id).add(key);
		ctx.invalidate();
	};
	const submit = () => {
		let payload: unknown;
		if (action.fields === null)
			try {
				payload = JSON.parse(
					String(draftOf(ctx, action.id)[JSON_DRAFT] ?? '{}'),
				);
			} catch {
				ctx.run(action.id, () => Promise.reject(new Error('INVALID_JSON')));
				return;
			}
		else
			payload = payloadOf({
				...values,
				...(subjectField && subject ? { [subjectField.key]: subject } : {}),
			});
		ctx.edit(action.id, payload, () => {
			ctx.ui.touched[action.id]?.clear();
			return subjectField && subject
				? ctx.msg('feedback.doneFor', {
						action: label,
						player: ctx.seatName(subject),
					})
				: ctx.msg('feedback.done', { action: label });
		});
	};
	const wide =
		fields.some((f) => f.type === 'counts') || action.fields === null;
	const controls =
		action.fields === null
			? html`<textarea
					class="mono"
					rows="3"
					aria-label=${ctx.msg('edit.payload', { action: label })}
					?disabled=${disabled}
					.value=${live(String(draft[JSON_DRAFT] ?? ''))}
					@input=${(e: Event) => {
						draftOf(ctx, action.id)[JSON_DRAFT] = (
							e.currentTarget as HTMLTextAreaElement
						).value;
					}}
				></textarea>`
			: fields.map((field) => {
					const id = `${fieldIdPrefix(action.id)}${field.key}`;
					const control = fieldControl(
						ctx,
						field,
						values[field.key],
						set(field.key),
						{ id, disabled },
					);
					return fields.length > 1 && field.type !== 'counts'
						? html`<label class="inline" for=${id}
								><span class="muted">${ctx.text(field.label)}</span>${control}</label
							>`
						: control;
				});
	return html`<form
			class=${`action-row${wide ? ' wide' : ''}`}
			data-action=${action.id}
			aria-label=${label}
			title=${action.description ? ctx.text(action.description) : nothing}
			@submit=${(e: Event) => {
				e.preventDefault();
				submit();
			}}
		>
			<span class="action-label">${label}</span>
			<span class="controls">${controls}</span>
			<button type="submit" class="primary" ?disabled=${disabled}>
				${fields.length === 0 && action.fields !== null ? label : submitLabel}
			</button>
		</form>
		${reasonLine(ctx, available)}`;
}

export function editTab(ctx: TabContext) {
	const { view } = ctx;
	if (!view)
		return html`<div class="empty">${ctx.msg('panel.waitingMatch')}</div>`;
	// Built-in `sandbox:*` actions have their own controls (Players, header, Rules).
	const actions = ctx.actions.filter((action) => action.plugin !== null);
	if (actions.length === 0)
		return html`<div class="empty">${ctx.msg('edit.none')}</div>`;
	const subject = editSubject(ctx);
	const usesSubject = actions.some((a) => a.fields?.some(isSubjectField));
	// Grouped by the untranslated group, so open sections survive a language change.
	const groups = new Map<
		string,
		{ title: string; actions: SandboxActionDescriptor[] }
	>();
	for (const action of actions) {
		const key = action.group
			? textKey(action.group)
			: (action.plugin ?? 'sandbox');
		const group = groups.get(key) ?? {
			title: action.group ? ctx.text(action.group) : ctx.msg('edit.otherGroup'),
			actions: [],
		};
		group.actions.push(action);
		groups.set(key, group);
	}
	return html`${
		usesSubject
			? html`<div class="row subject">
					<label class="field" for="bd-subject"
						><span class="label">${ctx.msg('edit.player')}</span></label
					>
					<select
						id="bd-subject"
						@change=${(e: Event) =>
							setEditSubject(ctx, (e.currentTarget as HTMLSelectElement).value)}
					>
						${view.players.map(
							({ id }) =>
								html`<option value=${id} ?selected=${id === subject}>
									${ctx.seatName(id)}
								</option>`,
						)}
					</select>
					<span class="muted">${ctx.msg('edit.playerHint')}</span>
				</div>`
			: nothing
	}
		${[...groups].map(([key, group], index) =>
			section(
				ctx,
				{
					key: `edit:${key}`,
					title: group.title,
					collapsible: true,
					open: index < 2,
				},
				() => group.actions.map((action) => actionRow(ctx, action, subject)),
			),
		)}`;
}
