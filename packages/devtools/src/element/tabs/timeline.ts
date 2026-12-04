import { exportSnapshot, forkMatch, importSnapshot } from '@bame/core/replay';
import { checkReplayConsistency } from '@bame/core/testing';
import { html, nothing } from 'lit-html';
import type { TabContext } from '../context.js';
import { notice } from './shared.js';

const SPEEDS = [100, 250, 500, 1000, 2000];
/** Most recent steps listed; older ones stay reachable through the scrub bar. */
const MAX_ROWS = 300;
const MAX_DIFFS = 40;

const short = (value: unknown) => {
	const text = JSON.stringify(value) ?? 'undefined';
	return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

function download(name: string, data: unknown) {
	const url = URL.createObjectURL(
		new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
	);
	const link = document.createElement('a');
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 0);
}

function pickFile(): Promise<string | null> {
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = 'application/json,.json';
		input.onchange = () => {
			const file = input.files?.[0];
			if (!file) resolve(null);
			else void file.text().then(resolve);
		};
		input.click();
	});
}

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
		await history.loadMatch(forkMatch(history.game, loaded.match, step));
		ctx.ui.selected = null;
		ctx.ui.notice = `Forked at #${step}`;
		ctx.store.returnToLive();
	});
}

export function timelineTab(ctx: TabContext) {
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
	const rows = [];
	for (let step = length; step >= Math.max(0, length - MAX_ROWS); step--) {
		const record = match.history[step - 1];
		rows.push(html`<li>
			<button
				type="button"
				class=${`step${selected === step ? ' active' : ''}`}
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
	const run = ctx.run;
	return html`<div class="row">
			<button type="button" @click=${() => play(ctx, length)} ?disabled=${length === 0}>
				⏵ Play
			</button>
			<label class="field" for="bd-speed"><span class="label">speed</span></label>
			<select
				id="bd-speed"
				@change=${(e: Event) =>
					store.setSpeed(Number((e.currentTarget as HTMLSelectElement).value))}
			>
				${SPEEDS.map(
					(ms) =>
						html`<option value=${ms} ?selected=${ctx.snapshot.timeline.speedMs === ms}>
							${ms}ms
						</option>`,
				)}
			</select>
			<button type="button" @click=${() => select(selected ?? length)}>Scrub</button>
			<span class="spacer"></span>
			<span class="muted">${length} moves</span>
		</div>
		<ol class="steps">
			${rows}
		</ol>
		${
			selected !== null && selected > 0
				? html`<div class="diff">
						<div class="muted">Diff #${selected - 1} → #${selected}</div>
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
								? html`<div class="muted">… ${diffs.length - MAX_DIFFS} more</div>`
								: nothing
						}
					</div>`
				: nothing
		}
		<div class="row">
			<button
				type="button"
				title="Replace the match with its history up to the selected step"
				?disabled=${selected === null || selected === length || ctx.pending}
				@click=${() => fork(ctx, selected ?? length)}
			>
				Fork here
			</button>
			<button
				type="button"
				@click=${() =>
					download(
						`${match.game}-${match.id.slice(0, 8)}-${length}.json`,
						exportSnapshot(history.game, match),
					)}
			>
				Export
			</button>
			<button
				type="button"
				?disabled=${ctx.pending}
				@click=${() =>
					run('import', async () => {
						const text = await pickFile();
						if (text === null) return;
						const result = importSnapshot(history.game, JSON.parse(text));
						await history.loadMatch(result.match);
						ui.selected = null;
						ui.notice =
							result.via === 'replay'
								? 'Imported (replayed from the log)'
								: `Imported from raw state: ${result.error}`;
						store.returnToLive();
					})}
			>
				Import
			</button>
			<button
				type="button"
				title="Replay the history twice and compare with the stored match"
				@click=${() =>
					run('check', async () => {
						const report = checkReplayConsistency(history.game, match);
						ui.notice = report.ok
							? 'Replay consistent ✓'
							: `Diverged at #${report.step}${report.error ? `: ${report.error}` : ''} (${report.diff
									.slice(0, 3)
									.map((d) => d.path.join('.'))
									.join(', ')})`;
					})}
			>
				Check
			</button>
		</div>
		${notice(ctx)}`;
}
