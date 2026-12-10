import type { Text } from '@bame/core/patterns';
import { html, nothing, type TemplateResult } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { LabDefinition, LabGroup, LabTrigger } from '../../lab.js';
import type { TabContext } from '../context.js';
import { fieldControl } from '../forms.js';
import { section, textKey } from './shared.js';

function triggerButton(
	ctx: TabContext,
	lab: LabDefinition,
	group: LabGroup,
	trigger: LabTrigger,
) {
	const label = ctx.text(trigger.label);
	const variantClass =
		trigger.active || trigger.variant === 'primary' ? 'primary' : '';
	const classes = [variantClass, trigger.active ? 'active' : '']
		.filter(Boolean)
		.join(' ');
	const onClick = () => {
		lab.onTrigger(group.id, trigger.id);
		if (trigger.behavior === 'collapse-preview') {
			const toolId = `lab:${group.id}:${trigger.id}`;
			ctx.ui.preview = {
				toolId,
				label: ctx.text(trigger.previewLabel ?? trigger.label),
				groupId: group.id,
				sawActive: false,
			};
			ctx.store.collapsePreview(toolId);
		}
	};
	return html`<button
		type="button"
		class=${classes || nothing}
		data-lab-trigger=${`${group.id}:${trigger.id}`}
		aria-pressed=${trigger.active !== undefined ? String(trigger.active) : nothing}
		?disabled=${trigger.disabled ?? false}
		title=${trigger.description ? ctx.text(trigger.description) : nothing}
		@click=${onClick}
	>
		${label}
	</button>`;
}

function renderTriggers(
	ctx: TabContext,
	lab: LabDefinition,
	group: LabGroup,
	triggers: readonly LabTrigger[],
): TemplateResult {
	const buckets: { key: string; subgroup?: Text; items: LabTrigger[] }[] = [];
	const bySub = new Map<string, (typeof buckets)[number]>();
	for (const trigger of triggers) {
		const subKey = trigger.subgroup ? textKey(trigger.subgroup) : '';
		let bucket = subKey ? bySub.get(subKey) : buckets[buckets.length - 1];
		if (!bucket || (!subKey && bucket.subgroup)) {
			bucket = {
				key: subKey || `_${buckets.length}`,
				subgroup: trigger.subgroup,
				items: [],
			};
			buckets.push(bucket);
			if (subKey) bySub.set(subKey, bucket);
		}
		bucket.items.push(trigger);
	}
	return html`${buckets.map((bucket) => {
		const buttons = html`<div class="button-list">
			${bucket.items.map((t) => triggerButton(ctx, lab, group, t))}
		</div>`;
		if (!bucket.subgroup) return buttons;
		return section(
			ctx,
			{
				key: `lab:${group.id}:${bucket.key}`,
				title: ctx.text(bucket.subgroup),
				className: 'subgroup',
			},
			() => buttons,
		);
	})}`;
}

function renderGroupBody(
	ctx: TabContext,
	lab: LabDefinition,
	group: LabGroup,
): TemplateResult {
	const triggers = group.triggers ?? [];
	const settings = group.settings ?? [];
	const resetBtn = group.reset
		? html`<button
				type="button"
				class="primary"
				data-lab-reset=${group.id}
				?disabled=${group.reset.disabled ?? false}
				@click=${() => lab.onReset?.(group.id)}
			>
				${ctx.text(group.reset.label)}
			</button>`
		: nothing;
	return html`<div class="edit-group">
		${triggers.length > 0 ? renderTriggers(ctx, lab, group, triggers) : nothing}
		${
			settings.length > 0
				? html`<div class="settings-card">
						<div class="card-head">
							<span>${ctx.msg('lab.settings')}</span>
							${resetBtn}
						</div>
						<div class="card-body">
							${repeat(
								settings,
								(field) => field.key,
								(field) => {
									const id = `bd-lab-${group.id}-${field.key}`;
									return html`<div class="card-row">
										<label class="card-label" for=${id}
											>${ctx.text(field.label)}</label
										>
										<span class="card-control"
											>${fieldControl(
												ctx,
												field,
												field.value,
												(next) =>
													lab.onSettingChange(group.id, field.key, next),
												{ id, disabled: field.disabled },
											)}</span
										>
									</div>`;
								},
							)}
						</div>
					</div>`
				: group.reset
					? html`<div class="button-list">${resetBtn}</div>`
					: nothing
		}
	</div>`;
}

/** Declarative UI Lab previews, falling back to `slot="lab"` when provided. */
export function labTab(ctx: TabContext, hasSlot: boolean) {
	const lab = ctx.host.lab;
	if (!lab) {
		return hasSlot
			? html`<div class="slotted"><slot name="lab"></slot></div>`
			: html`<p class="muted">${ctx.msg('lab.none')}</p>`;
	}
	return html`<div class="lab-tab">
		${lab.groups.map((group) =>
			section(
				ctx,
				{
					key: `lab:${group.id}`,
					title: ctx.text(group.label),
					meta: group.hint ? ctx.text(group.hint) : undefined,
					collapsible: true,
					open: group.defaultOpen ?? false,
				},
				() => renderGroupBody(ctx, lab, group),
			),
		)}
	</div>`;
}
