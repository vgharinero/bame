import { checkReplayConsistency } from '@bame/core/testing';
import { html, nothing, type TemplateResult } from 'lit-html';
import type { TabContext } from '../context.js';

import { checkIcon, section, warnIcon } from './shared.js';

const replayTimers = new WeakMap<object, ReturnType<typeof setTimeout>>();

/** Most recent steps listed; older ones stay reachable through the scrub bar. */
const MAX_ROWS = 300;
const MAX_DIFFS = 40;

export const short = (value: unknown) => {
	const text = JSON.stringify(value) ?? 'undefined';
	return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

const clip = (text: string, max = 60) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;

const isEmptyObject = (value: unknown) =>
	typeof value === 'object' &&
	value !== null &&
	!Array.isArray(value) &&
	Object.keys(value).length === 0;

function formatArgValue(value: unknown): string {
	if (typeof value === 'string') return value;
	if (
		value === null ||
		typeof value === 'number' ||
		typeof value === 'boolean' ||
		typeof value === 'undefined'
	)
		return String(value);
	if (Array.isArray(value)) return `[${value.map(formatArgValue).join(', ')}]`;
	return Object.entries(value as Record<string, unknown>)
		.map(([k, v]) => `${k}: ${formatArgValue(v)}`)
		.join(', ');
}

function formatArgs(args: readonly unknown[]): string | null {
	const compact = args.filter(
		(arg) => arg !== undefined && !isEmptyObject(arg),
	);
	if (compact.length === 0) return null;
	return clip(compact.map(formatArgValue).join(' · '));
}

function rawArgs(args: readonly unknown[]): string {
	return args.map((arg) => JSON.stringify(arg) ?? 'undefined').join(' ');
}

/** Start or resume auto-playback from the selected step (or the start). */
export function play(ctx: TabContext, length: number) {
	const { store, snapshot } = ctx;
	if (length <= 0) return;
	const start =
		snapshot.panelMode === 'scrubbing'
			? (snapshot.timeline.index ?? 0)
			: (ctx.ui.selected ?? 0);
	const index = start >= length ? 0 : start;
	if (snapshot.panelMode !== 'scrubbing' || index !== snapshot.timeline.index) {
		ctx.ui.selected = index;
		store.scrub(index, length);
	}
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
	const { store, snapshot, ui } = ctx;
	const length = timeline.length;
	const scrubbing = snapshot.panelMode === 'scrubbing';
	const selected =
		ui.selected !== null && ui.selected <= length ? ui.selected : null;
	const activeStep =
		scrubbing && snapshot.timeline.index !== null
			? snapshot.timeline.index
			: selected;
	const broken = new Map(timeline.broken.map((b) => [b.step, b.error]));
	const select = (step: number) => {
		if (step === length) {
			ui.selected = !scrubbing && ui.selected === step ? null : step;
			if (scrubbing) store.returnToLive();
			else ctx.invalidate();
			return;
		}
		ui.selected = step;
		store.scrub(step, length);
	};
	const rows: TemplateResult[] = [];
	for (let step = length; step >= Math.max(0, length - MAX_ROWS); step--) {
		const record = match.history[step - 1];
		const stateClass =
			activeStep === step ? (scrubbing ? ' active' : ' inspected') : '';
		const argsText = record ? formatArgs(record.args) : null;
		rows.push(html`<li>
			<button
				type="button"
				class=${`step${stateClass}`}
				data-step=${step}
				@click=${() => select(step)}
			>
				<span class="step-num mono muted">${
					step === length
						? html`<span
								class="turn-dot now step-now"
								title=${ctx.msg('history.now')}
								aria-label=${ctx.msg('history.now')}
							></span>`
						: nothing
				}#${step}</span>
				${
					record
						? html`<span class="step-seat">${ctx.seatName(record.playerId)}</span>
								<span class="step-move mono">${record.move}</span>
								${
									argsText
										? html`<span class="step-args mono muted" title=${rawArgs(record.args)}>${argsText}</span>`
										: nothing
								}`
						: html`<span class="muted">${ctx.msg('history.setup')}</span>`
				}
				${
					broken.has(step)
						? html`<span class="step-warn" title=${broken.get(step) ?? ''}>${warnIcon(12)}</span>`
						: nothing
				}
			</button>
		</li>`);
	}
	const diffs =
		activeStep !== null && activeStep > 0
			? timeline.diff(activeStep - 1, activeStep)
			: [];
	const playing = snapshot.timeline.playing;
	const replay = ui.replayCheck?.key === loaded.key ? ui.replayCheck : null;
	return html`<div class="history-tab">${section(
		ctx,
		{
			key: 'history:steps',
			title: ctx.msg('history.steps'),
			hint: ctx.msg('history.stepsTooltip'),
			meta: ctx.msg('history.stepsHint', { count: length }),
		},
		() => html`<ol class="steps">
				${rows}
			</ol>
			<div class="row history-actions">
				${
					scrubbing
						? nothing
						: html`<button
									type="button"
									data-control="history-play"
									?disabled=${length === 0 || ctx.pending}
									title=${ctx.msg('history.playTitle')}
									@click=${() => (playing ? store.pause() : play(ctx, length))}
								>
									${playing ? ctx.msg('history.pause') : ctx.msg('history.play')}
								</button>`
				}
				<span class="spacer"></span>
				<button
					type="button"
					class=${replay?.ok ? 'replay-ok' : ''}
					data-replay-status=${replay?.ok ? 'ok' : nothing}
					title=${ctx.msg('history.checkTitle')}
					?disabled=${ctx.pending}
					@click=${() =>
						ctx.run('check', async () => {
							const prev = replayTimers.get(ui);
							if (prev !== undefined) clearTimeout(prev);
							replayTimers.delete(ui);
							const report = checkReplayConsistency(history.game, match);
							const detail = report.ok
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
							ui.replayCheck = { key: loaded.key, ok: report.ok, detail };
							if (report.ok) {
								replayTimers.set(
									ui,
									setTimeout(() => {
										replayTimers.delete(ui);
										if (
											ui.replayCheck?.key === loaded.key &&
											ui.replayCheck.ok
										) {
											ui.replayCheck = null;
											ctx.invalidate();
										}
									}, 2500),
								);
							}
						})}
				>
					${
						replay?.ok
							? html`${checkIcon()}<span>${replay.detail}</span>`
							: ctx.msg('history.check')
					}
				</button>
			</div>
			${
				replay && !replay.ok
					? html`<div class="error" data-replay-status="error" role="status">${replay.detail}</div>`
					: nothing
			}`,
	)}
		${
			activeStep !== null && activeStep > 0
				? section(
						ctx,
						{
							key: 'history:diff',
							title: ctx.msg('history.diff', {
								from: activeStep - 1,
								to: activeStep,
							}),
						},
						() => html`<div class="diff">
							${
								diffs.length === 0
									? html`<div class="muted">${ctx.msg('history.noChange')}</div>`
									: diffs
											.slice(0, MAX_DIFFS)
											.map(
												(d) =>
													html`<div class="diff-row mono"><span class="diff-path">${d.path.join('.')}</span>: <span class="diff-before">${short(d.before)}</span> <span class="diff-arrow" aria-hidden="true">→</span> <span class="diff-after">${short(d.after)}</span></div>`,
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
		}</div>`;
}
