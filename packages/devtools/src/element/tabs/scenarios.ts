import { runScenario } from '@bame/core/replay';
import { html, nothing } from 'lit-html';
import type { TabContext } from '../context.js';
import type { AnyScenario } from '../host.js';
import { errorLine, notice } from './shared.js';

export function scenariosTab(ctx: TabContext, hasSlot: boolean) {
	const { host, view } = ctx;
	const history = host.history;
	const list =
		view && host.scenarios ? host.scenarios(view.players.map((p) => p.id)) : [];
	const load = (scenario: AnyScenario) =>
		ctx.run(`scenario:${scenario.id}`, async () => {
			if (!history || !view) return;
			await history.loadMatch(runScenario(scenario, { id: view.id }));
			ctx.ui.notice = `Loaded “${ctx.t(scenario.label)}”`;
		});
	return html`${
		list.length
			? html`<section class="group">
					<h3>match scenarios</h3>
					${list.map(
						(entry) =>
							html`<div class="row">
								<span>${ctx.t(entry.label)}</span>
								<span class="spacer"></span>
								<button
									type="button"
									?disabled=${!history || ctx.pending}
									title=${history ? entry.id : 'Needs a local match'}
									@click=${() => load(entry)}
								>
									Load
								</button>
							</div>`,
					)}
					${ctx.error?.action.startsWith('scenario:') ? errorLine(ctx) : nothing}
					${notice(ctx)}
				</section>`
			: nothing
	}
		${
			hasSlot
				? html`<section class="group slotted">
						<h3>previews</h3>
						<slot name="scenarios"></slot>
					</section>`
				: nothing
		}`;
}
