import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { NETWORK_OVERRIDES } from '../../network.js';
import type { TabContext } from '../context.js';

const isUrl = (value: string) => /^(https?:|data:|blob:|\/)/.test(value);

function avatar(text: string | undefined, name: string) {
	return html`<span class="avatar" aria-hidden="true"
		>${
			text && isUrl(text)
				? html`<img src=${text} alt="" />`
				: text || name.slice(0, 1).toUpperCase()
		}</span
	>`;
}

function turnCell(ctx: TabContext, id: string) {
	const { view, sandbox } = ctx;
	if (!view || view.status !== 'active')
		return html`<span class="muted">—</span>`;
	const waiting = view.turn.waitingFor ?? [];
	if (waiting.includes(id)) return html`<span class="waiting">… waiting</span>`;
	if (!waiting.length && view.turn.currentPlayerId === id)
		return html`<span class="now">▶ now</span>`;
	if (!sandbox) return nothing;
	const check = ctx.availability('sandbox:takeTurn');
	return html`<button
		type="button"
		?disabled=${ctx.pending || check !== true}
		title=${check === true ? `End the turn and give it to ${ctx.seatName(id)}` : check}
		@click=${() =>
			ctx.edit('sandbox:takeTurn', { playerId: id, exclusive: true }, () =>
				ctx.host.view.setPlayerId?.(id),
			)}
	>
		Take turn
	</button>`;
}

export function inspector(ctx: TabContext) {
	const { view, ui } = ctx;
	return html`<details
		class="inspector"
		.open=${ui.inspectorOpen}
		@toggle=${(e: Event) => {
			const open = (e.currentTarget as HTMLDetailsElement).open;
			if (open === ui.inspectorOpen) return;
			ui.inspectorOpen = open;
			ctx.invalidate();
		}}
	>
		<summary>Inspector (view JSON, turn, result)</summary>
		${
			ui.inspectorOpen && view
				? html`<pre class="json">
${JSON.stringify(
	{
		id: view.id,
		version: view.version,
		status: view.status,
		playerId: view.playerId,
		turn: view.turn,
		...(view.result ? { result: view.result } : {}),
		state: view.state,
	},
	null,
	2,
)}</pre
					>`
				: nothing
		}
	</details>`;
}

export function tableTab(ctx: TabContext) {
	const { view, sandbox, host } = ctx;
	if (!view) return html`<div class="empty">Waiting for the match…</div>`;
	const viewer = host.view.playerId();
	const overrides = ctx.snapshot.overrides;
	const bots = sandbox
		? html`<div class="row">
				<span class="label">Bots</span>
				<button
					type="button"
					class=${sandbox.paused ? 'primary' : ''}
					aria-pressed=${String(sandbox.paused)}
					?disabled=${ctx.pending || ctx.availability('sandbox:pause') !== true}
					@click=${() => ctx.edit('sandbox:pause', { paused: !sandbox.paused })}
				>
					${sandbox.paused ? '▶ Resume' : '⏸ Pause'}
				</button>
				<button
					type="button"
					title="Let one paused seat make a single move"
					?disabled=${
						ctx.pending ||
						!sandbox.paused ||
						ctx.availability('sandbox:step') !== true
					}
					@click=${() => ctx.edit('sandbox:step', {})}
				>
					Step 1
				</button>
				<span class="spacer"></span>
				<span class="muted">budget ${sandbox.stepBudget}</span>
			</div>`
		: nothing;
	const waiting = view.turn.waitingFor ?? [];
	const rows = repeat(
		view.players,
		(p) => p.id,
		({ id }) => {
			const seat = host.view.seat?.(id);
			const name = ctx.seatName(id);
			const presence = overrides[`${NETWORK_OVERRIDES.presencePrefix}${id}`];
			const controlled = sandbox?.controlled.includes(id) ?? false;
			const current =
				view.status === 'active' &&
				(waiting.length
					? waiting.includes(id)
					: view.turn.currentPlayerId === id);
			return html`<tr class=${current ? 'current' : ''}>
				<td>
					<div class="seat">
						${avatar(seat?.avatar, name)}
						<span class="name" title=${id}>${name}</span>
						<span class="kind" title=${seat?.bot ? 'Bot' : 'Human'}
							>${seat?.bot ? '🤖' : '●'}</span
						>
						${
							typeof presence === 'string'
								? html`<span class="presence" data-status=${presence}
										>${presence}</span
									>`
								: nothing
						}
					</div>
				</td>
				<td class="center">
					<input
						type="radio"
						name="bd-view"
						aria-label=${`View as ${name}`}
						.checked=${viewer === id}
						?disabled=${!host.view.setPlayerId}
						@change=${() => host.view.setPlayerId?.(id)}
					/>
				</td>
				<td class="center">
					<input
						type="checkbox"
						aria-label=${`Control ${name}`}
						.checked=${controlled}
						?disabled=${
							!sandbox ||
							ctx.pending ||
							ctx.availability('sandbox:control') !== true
						}
						@change=${() => {
							if (!sandbox) return;
							ctx.edit('sandbox:control', {
								playerIds: controlled
									? sandbox.controlled.filter((c) => c !== id)
									: [...sandbox.controlled, id],
							});
						}}
					/>
				</td>
				<td>${turnCell(ctx, id)}</td>
			</tr>`;
		},
	);
	return html`${bots}
		<table class="seats">
			<thead>
				<tr>
					<th>Seat</th>
					<th class="center" title="Seat the game renders">View</th>
					<th class="center" title="Seats that ignore pause">Control</th>
					<th>Turn</th>
				</tr>
			</thead>
			<tbody>
				${rows}
			</tbody>
		</table>
		${inspector(ctx)}`;
}
