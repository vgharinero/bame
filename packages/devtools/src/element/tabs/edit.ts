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

import {
	reasonLine,
	seatOptionLabel,
	section,
	targetIcon,
	textKey,
} from './shared.js';

const JSON_DRAFT = '__json';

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

const visibleFieldsOf = (action: SandboxActionDescriptor) =>
	(action.fields ?? []).filter((f) => !isSubjectField(f) && !isPickField(f));

const isQuickAction = (action: SandboxActionDescriptor) =>
	isPickAction(action) ||
	(action.fields !== null && visibleFieldsOf(action).length === 0);

function quickActionButton(
	ctx: TabContext,
	action: SandboxActionDescriptor,
	subject: string | null,
) {
	const available = ctx.availability(action.id);
	const disabled = ctx.pending || available !== true;
	const label = ctx.text(action.label);
	const pick = isPickAction(action);
	const subjectField = action.fields?.find(isSubjectField);
	const onClick = () => {
		if (pick) {
			ctx.store.pick(action.id);
			return;
		}
		const payload = payloadOf(
			subjectField && subject ? { [subjectField.key]: subject } : {},
		);
		ctx.edit(action.id, payload, () => {
			ctx.ui.touched[action.id]?.clear();
			if (action.behavior === 'collapse-preview') {
				ctx.ui.preview = {
					toolId: action.id,
					label,
					sawActive: false,
				};
				ctx.store.collapsePreview(action.id);
			}
			return subjectField && subject
				? ctx.msg('feedback.doneFor', {
						action: label,
						player: ctx.seatName(subject),
					})
				: ctx.msg('feedback.done', { action: label });
		});
	};
	return html`<span class="quick-action" data-action=${action.id}>
		<button
			type="button"
			class=${pick ? 'primary' : nothing}
			?disabled=${disabled}
			title=${action.description ? ctx.text(action.description) : nothing}
			@click=${onClick}
		>
			${pick ? targetIcon(14) : nothing}<span class="action-label">${label}</span>
		</button>
		${reasonLine(ctx, available)}
	</span>`;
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
	const { draft, values } = valuesOf(ctx, action);
	const fields = visibleFieldsOf(action);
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
			if (action.behavior === 'collapse-preview') {
				ctx.ui.preview = {
					toolId: action.id,
					label,
					sawActive: false,
				};
				ctx.store.collapsePreview(action.id);
			}
			return subjectField && subject
				? ctx.msg('feedback.doneFor', {
						action: label,
						player: ctx.seatName(subject),
					})
				: ctx.msg('feedback.done', { action: label });
		});
	};
	const singleCounts = fields.length === 1 && fields[0].type === 'counts';
	const useCard = fields.length > 1 || singleCounts || action.fields === null;
	const submitButton = html`<button type="submit" class="primary" ?disabled=${disabled}>
		${submitLabel}
	</button>`;
	const onSubmit = (e: Event) => {
		e.preventDefault();
		submit();
	};
	if (useCard) {
		const titleAttr = action.description
			? ctx.text(action.description)
			: nothing;
		return html`<div class="action-wrap">
			<form
				class="settings-card"
				data-action=${action.id}
				aria-label=${label}
				title=${titleAttr}
				@submit=${onSubmit}
			>
				<div class="card-head">
					<span>${label}</span>
					${singleCounts ? nothing : submitButton}
				</div>
				${
					action.fields === null
						? html`<div class="card-sub">
									<textarea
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
									></textarea>
								</div>`
						: singleCounts
							? fieldControl(
									ctx,
									fields[0],
									values[fields[0].key],
									set(fields[0].key),
									{
										id: `${fieldIdPrefix(action.id)}${fields[0].key}`,
										disabled,
										action: submitButton,
									},
								)
							: html`<div class="card-body">
										${fields.map((field) => {
											const id = `${fieldIdPrefix(action.id)}${field.key}`;
											const control = fieldControl(
												ctx,
												field,
												values[field.key],
												set(field.key),
												{ id, disabled },
											);
											if (field.type === 'counts')
												return html`<div class="card-sub">
													<span class="card-label">${ctx.text(field.label)}</span>
													${control}
												</div>`;
											return html`<div class="card-row">
												<label class="card-label" for=${id}
													>${ctx.text(field.label)}</label
												>
												<span class="card-control">${control}</span>
											</div>`;
										})}
									</div>`
				}
			</form>
			${reasonLine(ctx, available)}
		</div>`;
	}
	const controls = fields.map((field) => {
		const id = `${fieldIdPrefix(action.id)}${field.key}`;
		return fieldControl(ctx, field, values[field.key], set(field.key), {
			id,
			disabled,
		});
	});
	return html`<div class="action-item">
		<form
			class="action-row"
			data-action=${action.id}
			aria-label=${label}
			title=${action.description ? ctx.text(action.description) : nothing}
			@submit=${onSubmit}
		>
			<span class="action-label">${label}</span>
			<span class="controls">${controls}</span>
			${submitButton}
		</form>
		${reasonLine(ctx, available)}
	</div>`;
}

function renderGroupActions(
	ctx: TabContext,
	actions: SandboxActionDescriptor[],
	subject: string | null,
) {
	const blocks: { quick: boolean; items: SandboxActionDescriptor[] }[] = [];
	for (const action of actions) {
		const quick = isQuickAction(action);
		const last = blocks[blocks.length - 1];
		if (last && last.quick === quick) last.items.push(action);
		else blocks.push({ quick, items: [action] });
	}
	return blocks.map((block) =>
		block.quick
			? html`<div class="button-list">
					${block.items.map((action) => quickActionButton(ctx, action, subject))}
				</div>`
			: html`<div class="edit-card">
					${block.items.map((action) => actionRow(ctx, action, subject))}
				</div>`,
	);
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
	const subjectGroups = [...groups.entries()]
		.filter(([, group]) =>
			group.actions.some((a) => a.fields?.some(isSubjectField)),
		)
		.map(([key]) => key);
	const singleSubjectGroup =
		subjectGroups.length === 1 ? subjectGroups[0] : null;
	const subjectPicker =
		subjectGroups.length > 0
			? html`<div class="row subject" title=${ctx.msg('edit.playerHint')}>
					<label for="bd-subject">${ctx.msg('edit.player')}</label>
					<select
						id="bd-subject"
						@change=${(e: Event) =>
							setEditSubject(ctx, (e.currentTarget as HTMLSelectElement).value)}
					>
						${view.players.map(
							({ id }) =>
								html`<option value=${id} ?selected=${id === subject}>
									${seatOptionLabel(ctx, id)}
								</option>`,
						)}
					</select>
				</div>`
			: nothing;
	const collapsible = groups.size > 2;
	return html`${singleSubjectGroup ? nothing : subjectPicker}
		${[...groups].map(([key, group], index) =>
			section(
				ctx,
				{
					key: `edit:${key}`,
					title: group.title,
					collapsible,
					open: index < 2 || key === singleSubjectGroup,
				},
				() => html`<div class="edit-group">
					${key === singleSubjectGroup ? subjectPicker : nothing}
					${renderGroupActions(ctx, group.actions, subject)}
				</div>`,
			),
		)}`;
}
