import { html } from 'lit-html';
import type { TabContext } from '../context.js';

export function errorLine(ctx: TabContext) {
	const error = ctx.error;
	if (!error) return html``;
	return html`<div class="error" role="status">
		✗ ${ctx.t(error.code)}${error.params ? ` ${JSON.stringify(error.params)}` : ''}
		<span class="muted">(${error.action})</span>
	</div>`;
}

export function notice(ctx: TabContext) {
	return ctx.ui.notice
		? html`<div class="notice" role="status">${ctx.ui.notice}</div>`
		: html``;
}
