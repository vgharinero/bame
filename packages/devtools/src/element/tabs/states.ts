import { exportSnapshot, importSnapshot, runScenario } from '@bame/core/replay';
import { html, nothing } from 'lit-html';
import type { TabContext } from '../context.js';
import type { AnyScenario } from '../host.js';

import { confirmButton, section } from './shared.js';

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
		let settled = false;
		let focusTimer: ReturnType<typeof setTimeout> | null = null;
		const finish = (value: string | null) => {
			if (settled) return;
			settled = true;
			if (focusTimer !== null) clearTimeout(focusTimer);
			window.removeEventListener('focus', onFocus);
			input.remove();
			resolve(value);
		};
		const onFocus = () => {
			// Engines that do not dispatch `cancel` return window focus once the OS dialog closes.
			focusTimer = setTimeout(() => {
				if (!input.files?.length) finish(null);
			}, 300);
		};
		input.addEventListener('change', () => {
			const file = input.files?.[0];
			if (!file) finish(null);
			else void file.text().then(finish, () => finish(null));
		});
		input.addEventListener('cancel', () => finish(null));
		window.addEventListener('focus', onFocus);
		input.click();
	});
}

/** Everything that saves or loads a whole match: scenarios, export, import. */
export function statesTab(ctx: TabContext) {
	const { host, view, store, ui, timeline } = ctx;
	const history = host.history;
	const list =
		view && host.scenarios ? host.scenarios(view.players.map((p) => p.id)) : [];
	const load = (scenario: AnyScenario) =>
		ctx.run(`scenario:${scenario.id}`, async () => {
			if (!history || !view) return;
			await history.loadMatch(runScenario(scenario, { id: view.id }));
			ui.notice = ctx.msg('states.loaded', {
				scenario: ctx.text(scenario.label),
			});
		});
	const scenarios = host.scenarios
		? section(
				ctx,
				{
					key: 'states:scenarios',
					title: ctx.msg('states.scenarios'),
					hint: ctx.msg('states.scenariosHint'),
				},
				() =>
					list.length
						? html`<ul class="scenarios">
								${list.map(
									(entry) =>
										html`<li data-scenario=${entry.id}>
											<span class="scenario-text">
												<span class="scenario-title">${ctx.text(entry.label)}</span>
												${
													entry.description
														? html`<span class="scenario-desc">${ctx.text(entry.description)}</span>`
														: nothing
												}
											</span>
											${confirmButton(
												ctx,
												{
													key: `scenario:${entry.id}`,
													label: ctx.msg('states.load'),
													disabled: !history || ctx.pending,
													title: history
														? ctx.msg('states.replaceWith', {
																scenario: ctx.text(entry.label),
															})
														: ctx.msg('states.needsLocal'),
												},
												() => load(entry),
											)}
										</li>`,
								)}
							</ul>`
						: html`<div class="muted">${ctx.msg('states.none')}</div>`,
			)
		: nothing;
	const canReset = Boolean(timeline && timeline.timeline.length > 0);
	const files = history
		? section(
				ctx,
				{
					key: 'states:files',
					title: ctx.msg('states.files'),
					hint: ctx.msg('states.filesHint'),
				},
				() => html`<div class="row states-actions">
					<button
						type="button"
						?disabled=${ctx.pending}
						@click=${() =>
							ctx.run('export', async () => {
								const match = await history.getMatch();
								if (!match) return;
								download(
									`${match.game}-${match.id.slice(0, 8)}-${match.history.length}.json`,
									exportSnapshot(history.game, match),
								);
							})}
					>
						${ctx.msg('states.export')}
					</button>
					${confirmButton(
						ctx,
						{
							key: 'import',
							label: ctx.msg('states.import'),
							disabled: ctx.pending,
							title: ctx.msg('states.importTitle'),
						},
						() =>
							ctx.run('import', async () => {
								const text = await pickFile();
								if (text === null) return;
								const result = importSnapshot(history.game, JSON.parse(text));
								await history.loadMatch(result.match);
								ui.selected = null;
								ui.notice =
									result.via === 'replay'
										? ctx.msg('states.importedReplay')
										: ctx.msg('states.importedRaw', {
												error: String(result.error),
											});
								store.returnToLive();
							}),
					)}
					<span class="spacer"></span>
					${confirmButton(
						ctx,
						{
							key: 'reset',
							label: ctx.msg('states.reset'),
							disabled: !canReset || ctx.pending,
							title: ctx.msg('states.resetTitle'),
						},
						() =>
							ctx.run('reset', async () => {
								if (!timeline) return;
								await history.loadMatch(timeline.timeline.fork(0));
								ui.selected = null;
								ui.notice = ctx.msg('states.resetDone');
								store.returnToLive();
							}),
					)}
				</div>`,
			)
		: nothing;
	return html`${scenarios}${files}`;
}
