import { html, nothing, type TemplateResult } from 'lit-html';
import type { EditError, TabContext } from '../context.js';
import { humanizeCode } from '../messages.js';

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

/** The one feedback line at the bottom of the panel (error first, else notice). */
export function feedback(ctx: TabContext) {
	if (ctx.error)
		return html`<div class="feedback error" role="status" title=${ctx.error.code}>
			✗ ${describeError(ctx, ctx.error)}
		</div>`;
	if (ctx.ui.notice)
		return html`<div class="feedback notice" role="status">${ctx.ui.notice}</div>`;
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
		collapsible?: boolean;
		open?: boolean;
		className?: string;
	},
	body: () => TemplateResult | typeof nothing | unknown,
) {
	const { key, title, hint, collapsible, className } = options;
	const head = html`<span class="section-title">${title}</span>${
		hint ? html`<span class="hint muted">${hint}</span>` : nothing
	}`;
	if (!collapsible)
		return html`<section class=${`group ${className ?? ''}`} data-section=${key}>
			<h3>${head}</h3>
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
		<summary><h3>${head}</h3></summary>
		${open ? body() : nothing}
	</details>`;
}

/** Muted reason under a control that cannot be used right now. */
export function reasonLine(ctx: TabContext, reason: true | string) {
	if (reason === true) return nothing;
	return html`<div class="reason muted">ⓘ ${reasonText(ctx, reason)}</div>`;
}

/** How long an armed destructive button waits for its second click. */
export const CONFIRM_MS = 4000;
let disarmTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * A two-click guard for actions that replace the whole match (load, import,
 * fork): the first click arms the button (it asks to confirm), the second runs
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
			if (disarmTimer !== null) clearTimeout(disarmTimer);
			disarmTimer = null;
			if (ctx.ui.confirm === key) {
				ctx.ui.confirm = null;
				run();
				ctx.invalidate();
				return;
			}
			ctx.ui.confirm = key;
			disarmTimer = setTimeout(() => {
				disarmTimer = null;
				if (ctx.ui.confirm !== key) return;
				ctx.ui.confirm = null;
				ctx.invalidate();
			}, CONFIRM_MS);
			ctx.invalidate();
		}}
	>
		${armed ? ctx.msg('confirm.replace') : label}
	</button>`;
}
