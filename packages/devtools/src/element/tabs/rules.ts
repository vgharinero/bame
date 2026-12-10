import {
	listSandboxOptions,
	listSandboxSettings,
	type SandboxOptionDescriptor,
	type SandboxSettingDescriptor,
} from '@bame/sandbox';
import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from '../context.js';
import { fieldControl } from '../forms.js';
import { reasonLine, section, textKey } from './shared.js';

function options(ctx: TabContext): SandboxOptionDescriptor[] {
	const game = ctx.host.sandbox?.game;
	if (!game || !ctx.view) return [];
	try {
		return listSandboxOptions(game, ctx.view);
	} catch {
		return [];
	}
}

function gameSettings(ctx: TabContext): SandboxSettingDescriptor[] {
	const game = ctx.host.sandbox?.game;
	if (!game || !ctx.view) return [];
	try {
		return listSandboxSettings(game, ctx.view);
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
		? html`<span class="scenario-desc">${ctx.text(descriptor.description)}</span>`
		: nothing;
	if (descriptor.type === 'boolean')
		return html`<li class="option" data-option=${descriptor.key}>
			<label class="switch">
				<span class="scenario-text">
					<span class="scenario-title">${label}</span>
					${hint}
				</span>
				<input
					type="checkbox"
					role="switch"
					.checked=${live(Boolean(descriptor.value))}
					?disabled=${disabled}
					@change=${(e: Event) => set((e.currentTarget as HTMLInputElement).checked)}
				/>
			</label>
		</li>`;
	const key = `option:${descriptor.key}`;
	ctx.ui.drafts[key] ??= { value: descriptor.value };
	const draft = ctx.ui.drafts[key];
	return html`<li class="option option-field" data-option=${descriptor.key}>
		<div class="row">
			<span class="scenario-text">
				<span class="scenario-title">${label}</span>
				${hint}
			</span>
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
	</li>`;
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function positiveCounts(value: unknown): Record<string, number> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>)
			.filter(([, amount]) => typeof amount === 'number' && amount > 0)
			.sort(([a], [b]) => a.localeCompare(b)) as [string, number][],
	);
}

function canonicalSettingValue(
	setting: SandboxSettingDescriptor,
	value: unknown,
) {
	if (setting.type === 'counts') return positiveCounts(value);
	if (value === undefined) return null;
	return value;
}

function settingDraft(ctx: TabContext, setting: SandboxSettingDescriptor) {
	const key = `setting:${setting.key}`;
	const baseline = JSON.stringify(
		canonicalSettingValue(setting, setting.value),
	);
	const existing = ctx.ui.drafts[key] as
		| { baseline?: string; value?: unknown }
		| undefined;
	if (!existing || existing.baseline !== baseline) {
		ctx.ui.drafts[key] = {
			baseline,
			value: structuredClone(setting.value),
		};
	}
	return ctx.ui.drafts[key] as { baseline: string; value: unknown };
}

function isSettingDirty(ctx: TabContext, setting: SandboxSettingDescriptor) {
	if (setting.readOnly) return false;
	const draft = settingDraft(ctx, setting);
	return (
		JSON.stringify(canonicalSettingValue(setting, draft.value)) !==
		draft.baseline
	);
}

function isSettingValid(setting: SandboxSettingDescriptor, value: unknown) {
	if (value === undefined || value === null) return setting.optional;
	if (setting.type === 'number') {
		if (typeof value !== 'number' || !Number.isFinite(value)) return false;
		const integer =
			setting.integer ??
			(setting.step !== undefined && setting.unit !== 'percent');
		if (integer && !Number.isSafeInteger(value)) return false;
		if (setting.min !== undefined && value < setting.min) return false;
		if (setting.max !== undefined && value > setting.max) return false;
		return true;
	}
	if (setting.type === 'counts') {
		if (!value || typeof value !== 'object' || Array.isArray(value))
			return false;
		const min = setting.min ?? 0;
		return Object.values(value).every(
			(amount) =>
				typeof amount === 'number' &&
				Number.isSafeInteger(amount) &&
				amount >= min &&
				(setting.max === undefined || amount <= setting.max),
		);
	}
	if (setting.type === 'list') {
		if (!Array.isArray(value)) return false;
		if (setting.meta?.itemType === 'number')
			return value.every(
				(item) => typeof item === 'number' && Number.isFinite(item),
			);
		return true;
	}
	return true;
}

function writePatch(
	target: Record<string, unknown>,
	path: readonly string[],
	value: unknown,
) {
	let cursor = target;
	for (let i = 0; i < path.length - 1; i++) {
		const segment = path[i];
		if (UNSAFE_KEYS.has(segment)) return;
		const next = cursor[segment];
		if (!next || typeof next !== 'object' || Array.isArray(next))
			cursor[segment] = {};
		cursor = cursor[segment] as Record<string, unknown>;
	}
	const leaf = path[path.length - 1];
	if (leaf && !UNSAFE_KEYS.has(leaf)) cursor[leaf] = value;
}

function submitSettings(
	ctx: TabContext,
	items: readonly SandboxSettingDescriptor[],
) {
	const patch: Record<string, unknown> = {};
	for (const item of items) {
		const raw = settingDraft(ctx, item).value;
		const value = item.type === 'counts' ? positiveCounts(raw) : raw;
		writePatch(patch, item.path ?? [item.key], value);
	}
	ctx.edit('sandbox:configure', patch, () => {});
}

const settingControlId = (setting: SandboxSettingDescriptor) =>
	`bd-setting-${setting.key.replace(/[^A-Za-z0-9_-]/g, '-')}`;

interface SettingsCard {
	key?: string;
	title?: string;
	items: SandboxSettingDescriptor[];
}

function renderCardRow(
	ctx: TabContext,
	item: SandboxSettingDescriptor,
	disabled: boolean,
) {
	const draft = settingDraft(ctx, item);
	const id = settingControlId(item);
	const label = ctx.text(item.label);
	const hint = item.description ? ctx.text(item.description) : undefined;
	const itemDisabled = disabled || Boolean(item.readOnly);
	const control = fieldControl(
		ctx,
		item,
		draft.value,
		(value) => {
			draft.value = value;
			ctx.invalidate();
		},
		{ id, disabled: itemDisabled },
	);
	if (item.type === 'boolean')
		return html`<div class="card-row" data-setting=${item.key}>
			<label class="switch" for=${id} title=${hint ?? nothing}>
				<span class="card-label">${label}</span>
				${control}
			</label>
		</div>`;
	return html`<div class="card-row" data-setting=${item.key}>
		<label class="card-label" for=${id} title=${hint ?? nothing}>${label}</label>
		<span class="card-control">${control}</span>
	</div>`;
}

function renderSettingsCard(
	ctx: TabContext,
	card: SettingsCard,
	configureBlocked: boolean,
) {
	const disabled = ctx.pending || configureBlocked;
	const dirtyItems = card.items.filter((item) => isSettingDirty(ctx, item));
	const dirty = dirtyItems.length > 0;
	const canSubmit =
		!disabled &&
		dirty &&
		dirtyItems.every((item) =>
			isSettingValid(item, settingDraft(ctx, item).value),
		);
	const scalars = card.items.filter((item) => item.type !== 'counts');
	const counts = card.items.filter((item) => item.type === 'counts');
	const singleCountsCard =
		!card.title && counts.length === 1 && scalars.length === 0;
	const headerTitle =
		card.title ??
		(singleCountsCard ? ctx.text(counts[0].label) : ctx.msg('rules.general'));
	return html`<form
		class="settings-card"
		data-entity=${card.key ?? nothing}
		@submit=${(e: Event) => {
			e.preventDefault();
			if (canSubmit) submitSettings(ctx, dirtyItems);
		}}
	>
		<div class="card-head">
			<span>${headerTitle}</span>
			${
				dirty
					? html`<button type="submit" class="primary" ?disabled=${!canSubmit}>
							${ctx.msg('rules.set')}
						</button>`
					: nothing
			}
		</div>
		${
			scalars.length
				? html`<div class="card-body">
						${scalars.map((item) => renderCardRow(ctx, item, disabled))}
					</div>`
				: nothing
		}
		${counts.map((item) => {
			const draft = settingDraft(ctx, item);
			const id = settingControlId(item);
			const itemDisabled = disabled || Boolean(item.readOnly);
			return html`<div class="card-sub" data-setting=${item.key}>
				${
					singleCountsCard
						? nothing
						: html`<span class="card-label">${ctx.text(item.label)}</span>`
				}
				${fieldControl(
					ctx,
					item,
					draft.value,
					(value) => {
						draft.value = value;
						ctx.invalidate();
					},
					{ id, disabled: itemDisabled, fillAll: false },
				)}
			</div>`;
		})}
	</form>`;
}

function buildGroupCards(
	ctx: TabContext,
	items: readonly SandboxSettingDescriptor[],
): SettingsCard[] {
	const cards: SettingsCard[] = [];
	const entities = new Map<string, SettingsCard>();
	let scalarCard: SettingsCard | null = null;
	for (const item of items) {
		if (item.subgroup) {
			scalarCard = null;
			const subKey = textKey(item.subgroup);
			let card = entities.get(subKey);
			if (!card) {
				card = { key: subKey, title: ctx.text(item.subgroup), items: [] };
				entities.set(subKey, card);
				cards.push(card);
			}
			card.items.push(item);
			continue;
		}
		if (item.type === 'counts') {
			scalarCard = null;
			cards.push({ key: item.key, items: [item] });
			continue;
		}
		if (!scalarCard) {
			scalarCard = { items: [] };
			cards.push(scalarCard);
		}
		scalarCard.items.push(item);
	}
	return cards;
}

function renderSettingsGroups(
	ctx: TabContext,
	list: SandboxSettingDescriptor[],
) {
	const avail = ctx.availability('sandbox:configure');
	const configureBlocked = avail !== true;
	const groups = new Map<
		string,
		{ title: string; items: SandboxSettingDescriptor[] }
	>();
	for (const item of list) {
		const key = item.group ? textKey(item.group) : '__default__';
		const group = groups.get(key) ?? {
			title: item.group ? ctx.text(item.group) : '',
			items: [],
		};
		group.items.push(item);
		groups.set(key, group);
	}
	const collapsible = groups.size > 1;
	const entries = [...groups.entries()];
	return html`${entries.map(([groupKey, group], index) => {
		const cards = buildGroupCards(ctx, group.items);
		const content = () =>
			html`<div class="edit-group">
				${cards.map((card) => renderSettingsCard(ctx, card, configureBlocked))}
			</div>`;
		if (!group.title && entries.length === 1) return content();
		return section(
			ctx,
			{
				key: `rules:group:${groupKey}`,
				title: group.title,
				className: 'subgroup',
				collapsible,
				open: index === 0,
			},
			content,
		);
	})}
	${reasonLine(ctx, avail)}`;
}

export function rulesTab(ctx: TabContext, hasSlot: boolean) {
	const list = options(ctx);
	const settingsList = gameSettings(ctx);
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
						html`<ul class="scenarios">
							${list.map((descriptor) => option(ctx, descriptor))}
						</ul>
						${reasonLine(ctx, ctx.availability('sandbox:option'))}`,
				)
			: nothing
	}
		${
			settingsList.length || hasSlot
				? section(
						ctx,
						{
							key: 'rules:game',
							title: ctx.msg('rules.game'),
							className:
								hasSlot && !settingsList.length ? 'slotted' : undefined,
						},
						() => html`${settingsList.length ? renderSettingsGroups(ctx, settingsList) : nothing}
							${hasSlot ? html`<slot name="rules"></slot>` : nothing}`,
					)
				: nothing
		}`;
}
