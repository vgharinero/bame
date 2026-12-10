import type { Text } from '@bame/core/patterns';
import { html, nothing, type TemplateResult } from 'lit-html';
import type { EditError, TabContext } from '../context.js';
import { humanizeCode } from '../messages.js';

/** A stable id for a `Text` (its key, namespaced): the same in every language. */
export const textKey = (text: Text) =>
	typeof text === 'string'
		? text
		: `${text.ns ? `${text.ns}:` : ''}${text.key}`;

/** An error code as text: `errors:<CODE>` with its params, else the humanized code. */
export function codeText(
	ctx: TabContext,
	code: string,
	params?: Record<string, unknown>,
): string {
	const values = Object.fromEntries(
		Object.entries(params ?? {}).filter(
			([, value]) => typeof value === 'string' || typeof value === 'number',
		),
	) as Record<string, string | number>;
	return (
		ctx.lookup({ ns: 'errors', key: code, params: values }) ??
		humanizeCode(code)
	);
}

/** Why a control can't be used (an availability code) as text. */
export const reasonText = (ctx: TabContext, reason: string) =>
	codeText(ctx, reason);

/** A field's label for an action's error (`params.field` holds its key). */
function fieldLabel(ctx: TabContext, actionId: string, key: string) {
	const field = ctx.actions
		.find((action) => action.id === actionId)
		?.fields?.find((f) => f.key === key);
	return field ? ctx.text(field.label) : key;
}

/** Readable text for an edit error: translated code, else a humanized one. */
export function describeError(ctx: TabContext, error: EditError): string {
	const base = codeText(ctx, error.code, error.params);
	const params = error.params ?? {};
	const field = typeof params.field === 'string' ? params.field : undefined;
	const issues = Array.isArray(params.issues)
		? (params.issues as { message?: string; path?: string[] }[])
		: [];
	if (field)
		return `${base} · ${ctx.msg('error.invalidField', {
			field: fieldLabel(ctx, error.action, field),
		})}`;
	if (issues.length)
		return `${base} · ${issues
			.slice(0, 2)
			.map((i) => (i.path?.length ? `${i.path.join('.')}: ` : '') + i.message)
			.join('; ')}`;
	return base;
}

export function checkIcon(size = 12) {
	return html`<svg width=${size} height=${size} viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<polyline points="2.5,6.2 5,8.7 9.5,3.5" />
	</svg>`;
}

export function crossIcon(size = 12) {
	return html`<svg width=${size} height=${size} viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
		<line x1="3" y1="3" x2="9" y2="9" />
		<line x1="9" y1="3" x2="3" y2="9" />
	</svg>`;
}

export function infoIcon(size = 12) {
	return html`<svg width=${size} height=${size} viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true">
		<circle cx="6" cy="6" r="4.5" />
		<line x1="6" y1="5.5" x2="6" y2="8.5" />
		<circle cx="6" cy="3.8" r="0.6" fill="currentColor" stroke="none" />
	</svg>`;
}

export function warnIcon(size = 12) {
	return html`<svg width=${size} height=${size} viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M6 1.8L10.8 10H1.2L6 1.8Z" />
		<line x1="6" y1="4.8" x2="6" y2="7.2" />
		<circle cx="6" cy="8.6" r="0.55" fill="currentColor" stroke="none" />
	</svg>`;
}

export function chevronIcon(size = 12) {
	return html`<svg class="chevron" width=${size} height=${size} viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<polyline points="4.5,3 7.5,6 4.5,9" />
	</svg>`;
}

export function targetIcon(size = 14) {
	return html`<svg width=${size} height=${size} viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true">
		<circle cx="7" cy="7" r="4" />
		<line x1="7" y1="1.5" x2="7" y2="3" />
		<line x1="7" y1="11" x2="7" y2="12.5" />
		<line x1="1.5" y1="7" x2="3" y2="7" />
		<line x1="11" y1="7" x2="12.5" y2="7" />
		<circle cx="7" cy="7" r="1" fill="currentColor" stroke="none" />
	</svg>`;
}

export function flagIcon(size = 11) {
	return html`<svg width=${size} height=${size} viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<line x1="3" y1="2" x2="3" y2="10.2" />
		<path d="M3 2.2h6.2L7.7 4.5 9.2 6.8H3" />
	</svg>`;
}

export function chevronsUpIcon(size = 14) {
	return html`<svg width=${size} height=${size} viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<polyline points="3.5,6.5 7,3 10.5,6.5" />
		<polyline points="3.5,10.5 7,7 10.5,10.5" />
	</svg>`;
}

/** The one feedback line at the bottom of the panel (error first, else notice). */
export function feedback(ctx: TabContext) {
	if (ctx.error)
		return html`<div class="feedback error" role="status" title=${ctx.error.code}>
			${crossIcon()}<span>${describeError(ctx, ctx.error)}</span>
		</div>`;
	if (ctx.ui.notice)
		return html`<div class="feedback notice" role="status">${ctx.ui.noticeOk ? checkIcon() : nothing}<span>${ctx.ui.notice}</span></div>`;
	return nothing;
}

/**
 * A titled section; `collapsible` ones remember their open state per `key`.
 * `hint` is a muted one-liner next to the title.
 */
export function section(
	ctx: TabContext,
	options: {
		key: string;
		title: string;
		hint?: string;
		meta?: string;
		collapsible?: boolean;
		open?: boolean;
		className?: string;
	},
	body: () => TemplateResult | typeof nothing | unknown,
) {
	const { key, title, hint, meta, collapsible, className } = options;
	const head = html`<span class="section-title">${title}</span>${
		meta ? html`<span class="hint muted">${meta}</span>` : nothing
	}`;
	if (!collapsible)
		return html`<section class=${`group ${className ?? ''}`} data-section=${key}>
			<h3 title=${hint ?? nothing}>${head}</h3>
			${body()}
		</section>`;
	const open = ctx.isOpen(key, options.open ?? false);
	return html`<details
		class=${`group ${className ?? ''}`}
		data-section=${key}
		.open=${open}
		@toggle=${(e: Event) => {
			const now = (e.currentTarget as HTMLDetailsElement).open;
			if (now !== ctx.isOpen(key, options.open ?? false)) ctx.setOpen(key, now);
		}}
	>
		<summary><h3 title=${hint ?? nothing}><span class="section-title">${title}</span>${chevronIcon(12)}${
			meta ? html`<span class="hint muted">${meta}</span>` : nothing
		}</h3></summary>
		${open ? body() : nothing}
	</details>`;
}

/** Muted reason under a control that cannot be used right now. */
export function reasonLine(ctx: TabContext, reason: true | string) {
	if (reason === true) return nothing;
	return html`<div class="reason muted">${infoIcon()}<span>${reasonText(ctx, reason)}</span></div>`;
}

/** How long an armed destructive button waits for its second click. */
export const CONFIRM_MS = 4000;
const disarmTimers = new WeakMap<object, ReturnType<typeof setTimeout>>();

/**
 * A two-click guard for actions that replace the whole match (load, import,
 * fork, reset): the first click arms the button (it asks to confirm), the second runs
 * `run`. It disarms after `CONFIRM_MS`, on a tab change or a new match.
 */
export function confirmButton(
	ctx: TabContext,
	options: {
		/** Unique per control, e.g. `'fork'`, `'scenario:<id>'`. */
		key: string;
		label: string;
		title?: string;
		disabled?: boolean;
		className?: string;
	},
	run: () => void,
) {
	const { key, label, title, disabled, className } = options;
	const armed = ctx.ui.confirm === key;
	return html`<button
		type="button"
		class=${`${className ?? ''}${armed ? ' confirm' : ''}`.trim()}
		data-guard=${key}
		data-armed=${armed ? 'true' : 'false'}
		?disabled=${disabled ?? false}
		title=${armed ? ctx.msg('confirm.title') : (title ?? nothing)}
		@click=${() => {
			const prev = disarmTimers.get(ctx.ui);
			if (prev !== undefined) clearTimeout(prev);
			disarmTimers.delete(ctx.ui);
			if (ctx.ui.confirm === key) {
				ctx.ui.confirm = null;
				run();
				ctx.invalidate();
				return;
			}
			ctx.ui.confirm = key;
			disarmTimers.set(
				ctx.ui,
				setTimeout(() => {
					disarmTimers.delete(ctx.ui);
					if (ctx.ui.confirm !== key) return;
					ctx.ui.confirm = null;
					ctx.invalidate();
				}, CONFIRM_MS),
			);
			ctx.invalidate();
		}}
	>
		${armed ? ctx.msg('confirm.replace') : label}
	</button>`;
}

/** Formats a seat name with its local/bot role for player pickers and tables. */
export function seatOptionLabel(ctx: TabContext, id: string): string {
	const name = ctx.seatName(id);
	const tags: string[] = [];
	if (ctx.sandbox) {
		tags.push(
			ctx.msg(
				ctx.sandbox.controlled.includes(id) ? 'players.you' : 'players.bot',
			),
		);
	} else {
		if (id === ctx.host.view.playerId()) tags.push(ctx.msg('players.you'));
		if (ctx.host.view.seat?.(id)?.bot) tags.push(ctx.msg('players.botSeat'));
	}
	return tags.length ? `${name} (${tags.join(' · ')})` : name;
}
