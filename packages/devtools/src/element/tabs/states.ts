import { exportSnapshot, importSnapshot, runScenario } from '@bame/core/replay';
import { html, nothing } from 'lit-html';
import type { TabContext } from '../context.js';
import type { AnyScenario } from '../host.js';
import { MESSAGES } from '../messages.js';
import { section } from './shared.js';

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

/** Everything that saves or loads a whole match: scenarios, export, import. */
export function statesTab(ctx: TabContext) {
	const { host, view, store, ui } = ctx;
	const history = host.history;
	const list =
		view && host.scenarios ? host.scenarios(view.players.map((p) => p.id)) : [];
	const load = (scenario: AnyScenario) =>
		ctx.run(`scenario:${scenario.id}`, async () => {
			if (!history || !view) return;
			await history.loadMatch(runScenario(scenario, { id: view.id }));
			ui.notice = MESSAGES.loaded(ctx.t(scenario.label));
		});
	const scenarios = host.scenarios
		? section(
				ctx,
				{
					key: 'states:scenarios',
					title: 'Match scenarios',
					hint: 'Load replaces the current match',
				},
				() =>
					list.length
						? html`<ul class="scenarios">
								${list.map(
									(entry) =>
										html`<li data-scenario=${entry.id}>
											<span class="scenario-text">
												<span>${ctx.t(entry.label)}</span>
												${
													entry.description
														? html`<span class="muted">${ctx.t(entry.description)}</span>`
														: nothing
												}
											</span>
											<button
												type="button"
												?disabled=${!history || ctx.pending}
												title=${history ? `Replace the match with “${ctx.t(entry.label)}”` : 'Needs a local match'}
												@click=${() => load(entry)}
											>
												Load
											</button>
										</li>`,
								)}
							</ul>`
						: html`<div class="muted">No scenarios for this match.</div>`,
			)
		: nothing;
	const files = history
		? section(
				ctx,
				{
					key: 'states:files',
					title: 'Save and load',
					hint: 'Whole match as a JSON file',
				},
				() => html`<div class="row">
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
						Export
					</button>
					<button
						type="button"
						?disabled=${ctx.pending}
						title="Replace the match with a saved one"
						@click=${() =>
							ctx.run('import', async () => {
								const text = await pickFile();
								if (text === null) return;
								const result = importSnapshot(history.game, JSON.parse(text));
								await history.loadMatch(result.match);
								ui.selected = null;
								ui.notice =
									result.via === 'replay'
										? MESSAGES.importedReplay
										: MESSAGES.importedRaw(String(result.error));
								store.returnToLive();
							})}
					>
						Import
					</button>
				</div>`,
			)
		: nothing;
	return html`${scenarios}${files}`;
}
