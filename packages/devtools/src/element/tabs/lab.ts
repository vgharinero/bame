import { html } from 'lit-html';

/** Game-provided visual previews (`slot="lab"`). */
export function labTab() {
	return html`<div class="slotted"><slot name="lab"></slot></div>`;
}
