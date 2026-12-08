import { checkReplayConsistency } from '@bame/core/testing';
import { html, nothing, type TemplateResult } from 'lit-html';
import type { TabContext } from '../context.js';

import { confirmButton, section } from './shared.js';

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
		ctx.ui.notice = ctx.msg('history.forked', { step });
		ctx.store.returnToLive();
	});
}

export function historyTab(ctx: TabContext) {
	const history = ctx.host.history;
	const loaded = ctx.timeline;
	if (!history) return nothing;
	if (!loaded)
		return html`<div class="empty">${ctx.msg('history.loading')}</div>`;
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
						: html`<span class="muted">${ctx.msg('history.setup')}</span>`
				}
				${step === length ? html`<span class="now">${ctx.msg('history.now')}</span>` : nothing}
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
			title: ctx.msg('history.steps'),
			hint: ctx.msg('history.stepsHint', { count: length }),
		},
		() => html`<ol class="steps">
				${rows}
			</ol>
			<div class="row">
				${confirmButton(
					ctx,
					{
						key: `fork:${selected}`,
						label: ctx.msg('history.fork'),
						className: 'primary',
						title: ctx.msg('history.forkTitle'),
						disabled: selected === null || selected === length || ctx.pending,
					},
					() => fork(ctx, selected ?? length),
				)}
				<span class="spacer"></span>
				<button
					type="button"
					title=${ctx.msg('history.checkTitle')}
					@click=${() =>
						ctx.run('check', async () => {
							const report = checkReplayConsistency(history.game, match);
							ui.notice = report.ok
								? ctx.msg('history.replayOk')
								: ctx.msg('history.replayDiverged', {
										step: report.step ?? 0,
										detail:
											report.error ??
											report.diff
												.slice(0, 3)
												.map((d) => d.path.join('.'))
												.join(', '),
									});
						})}
				>
					${ctx.msg('history.check')}
				</button>
			</div>`,
	)}
		${
			selected !== null && selected > 0
				? section(
						ctx,
						{
							key: 'history:diff',
							title: ctx.msg('history.diff', {
								from: selected - 1,
								to: selected,
							}),
						},
						() => html`<div class="diff">
							${
								diffs.length === 0
									? html`<div class="muted">${ctx.msg('history.noChange')}</div>`
									: diffs.slice(0, MAX_DIFFS).map(
											(d) =>
												html`<div class="mono">
													${d.path.join('.')}: ${short(d.before)} → ${short(d.after)}
												</div>`,
										)
							}
							${
								diffs.length > MAX_DIFFS
									? html`<div class="muted">${ctx.msg('history.moreDiffs', { count: diffs.length - MAX_DIFFS })}</div>`
									: nothing
							}
						</div>`,
					)
				: nothing
		}`;
}
