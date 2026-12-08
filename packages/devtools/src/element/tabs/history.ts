import { checkReplayConsistency } from '@bame/core/testing';
import { html, nothing, type TemplateResult } from 'lit-html';
import type { TabContext } from '../context.js';
import { MESSAGES } from '../messages.js';
import { section } from './shared.js';

/** Most recent steps listed; older ones stay reachable through the scrub bar. */
const MAX_ROWS = 300;
const MAX_DIFFS = 40;

export const short = (value: unknown) => {
	const text = JSON.stringify(value) ?? 'undefined';
	return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

/** Start or resume auto-playback from the selected step (or the start). */
export function play(ctx: TabContext, length: number) {
	const { store, snapshot } = ctx;
	if (snapshot.panelMode !== 'scrubbing')
		store.scrub(ctx.ui.selected ?? 0, length);
	store.play();
}

/** Replace the match with its history up to `step`. */
export function fork(ctx: TabContext, step: number) {
	const history = ctx.host.history;
	const loaded = ctx.timeline;
	if (!history || !loaded) return;
	ctx.run('fork', async () => {
		await history.loadMatch(loaded.timeline.fork(step));
		ctx.ui.selected = null;
		ctx.ui.notice = MESSAGES.forked(step);
		ctx.store.returnToLive();
	});
}

export function historyTab(ctx: TabContext) {
	const history = ctx.host.history;
	const loaded = ctx.timeline;
	if (!history) return nothing;
	if (!loaded) return html`<div class="empty">Loading history…</div>`;
	const { match, timeline } = loaded;
	const { store, ui } = ctx;
	const length = timeline.length;
	const selected =
		ui.selected !== null && ui.selected <= length ? ui.selected : null;
	const broken = new Map(timeline.broken.map((b) => [b.step, b.error]));
	const select = (step: number) => {
		ui.selected = step;
		store.scrub(step, length);
	};
	const rows: TemplateResult[] = [];
	for (let step = length; step >= Math.max(0, length - MAX_ROWS); step--) {
		const record = match.history[step - 1];
		rows.push(html`<li>
			<button
				type="button"
				class=${`step${selected === step ? ' active' : ''}`}
				data-step=${step}
				@click=${() => select(step)}
			>
				<span class="mono muted">#${step}</span>
				${
					record
						? html`<span>${ctx.seatName(record.playerId)}</span>
								<span class="mono">${record.move}</span>
								<span class="mono muted">${record.args.map(short).join(' ')}</span>`
						: html`<span class="muted">setup</span>`
				}
				${step === length ? html`<span class="now">now</span>` : nothing}
				${
					broken.has(step)
						? html`<span class="waiting" title=${broken.get(step) ?? ''}>⚠</span>`
						: nothing
				}
			</button>
		</li>`);
	}
	const diffs =
		selected !== null && selected > 0
			? timeline.diff(selected - 1, selected)
			: [];
	return html`${section(
		ctx,
		{
			key: 'history:steps',
			title: 'Steps',
			hint: `${MESSAGES.moves(length)} · click to scrub`,
		},
		() => html`<ol class="steps">
				${rows}
			</ol>
			<div class="row">
				<button
					type="button"
					class="primary"
					title="Replace the match with its history up to the selected step"
					?disabled=${selected === null || selected === length || ctx.pending}
					@click=${() => fork(ctx, selected ?? length)}
				>
					Fork here
				</button>
				<span class="spacer"></span>
				<button
					type="button"
					title="Replay the history twice and compare with the stored match"
					@click=${() =>
						ctx.run('check', async () => {
							const report = checkReplayConsistency(history.game, match);
							ui.notice = report.ok
								? MESSAGES.replayOk
								: MESSAGES.replayDiverged(
										report.step ?? 0,
										report.error ??
											report.diff
												.slice(0, 3)
												.map((d) => d.path.join('.'))
												.join(', '),
									);
						})}
				>
					Replay check
				</button>
			</div>`,
	)}
		${
			selected !== null && selected > 0
				? section(
						ctx,
						{
							key: 'history:diff',
							title: MESSAGES.diffTitle(selected - 1, selected),
						},
						() => html`<div class="diff">
							${
								diffs.length === 0
									? html`<div class="muted">No state change</div>`
									: diffs.slice(0, MAX_DIFFS).map(
											(d) =>
												html`<div class="mono">
													${d.path.join('.')}: ${short(d.before)} → ${short(d.after)}
												</div>`,
										)
							}
							${
								diffs.length > MAX_DIFFS
									? html`<div class="muted">${MESSAGES.moreDiffs(diffs.length - MAX_DIFFS)}</div>`
									: nothing
							}
						</div>`,
					)
				: nothing
		}`;
}
