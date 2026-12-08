import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { NETWORK_OVERRIDES } from '../../network.js';
import type { TabContext } from '../context.js';
import { MESSAGES } from '../messages.js';
import { section } from './shared.js';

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

/** Seats the game waits on right now (the current player when nobody else). */
export function actingSeats(ctx: TabContext): string[] {
	const { view } = ctx;
	if (!view || view.status !== 'active') return [];
	const waiting = view.turn.waitingFor ?? [];
	return waiting.length ? [...waiting] : [view.turn.currentPlayerId];
}

/**
 * Change who plays a seat. The view follows so the game never stalls and you
 * never act for a bot: taking over a seat the game waits on (or while you
 * only spectate) views it; handing the viewed seat to a bot moves the view
 * to another seat you play, if any.
 */
export function setPlayedBy(ctx: TabContext, id: string, you: boolean) {
	const { sandbox, host } = ctx;
	if (!sandbox) return;
	const controlled = you
		? [...new Set([...sandbox.controlled, id])]
		: sandbox.controlled.filter((c) => c !== id);
	const viewer = host.view.playerId();
	const acting = actingSeats(ctx);
	ctx.edit('sandbox:control', { playerIds: controlled }, () => {
		const setView = host.view.setPlayerId;
		if (setView) {
			if (you) {
				if (
					acting.includes(id) ||
					viewer === null ||
					!sandbox.controlled.includes(viewer)
				)
					setView(id);
			} else if (viewer === id) {
				const next =
					controlled.find((c) => acting.includes(c)) ?? controlled[0];
				if (next) setView(next);
			}
		}
		const name = ctx.seatName(id);
		return you ? MESSAGES.nowPlayedByYou(name) : MESSAGES.nowPlayedByBot(name);
	});
}

function playedBy(ctx: TabContext, id: string) {
	const { sandbox } = ctx;
	const seat = ctx.host.view.seat?.(id);
	if (!sandbox)
		return html`<span class="muted">${seat?.bot ? '🤖 Bot' : 'Human'}</span>`;
	const you = sandbox.controlled.includes(id);
	const check = ctx.availability('sandbox:control');
	const disabled = ctx.pending || check !== true;
	const name = ctx.seatName(id);
	return html`<span
		class="segmented"
		role="group"
		aria-label=${MESSAGES.playedBy(name)}
		title=${check === true ? MESSAGES.playedBy(name) : check}
	>
		<button
			type="button"
			data-played-by="bot"
			aria-pressed=${String(!you)}
			?disabled=${disabled}
			@click=${() => you && setPlayedBy(ctx, id, false)}
		>
			Bot
		</button>
		<button
			type="button"
			data-played-by="you"
			aria-pressed=${String(you)}
			?disabled=${disabled}
			@click=${() => !you && setPlayedBy(ctx, id, true)}
		>
			You
		</button>
	</span>`;
}

function turnCell(ctx: TabContext, id: string) {
	const { view, sandbox, host } = ctx;
	if (!view || view.status !== 'active')
		return html`<span class="muted">—</span>`;
	const waiting = view.turn.waitingFor ?? [];
	const yours = sandbox?.controlled.includes(id) ?? false;
	const viewer = host.view.playerId();
	if (waiting.includes(id)) {
		if (yours && viewer !== id && host.view.setPlayerId)
			return html`<span class="waiting yours">… yours</span>
				<button
					type="button"
					class="switch-view"
					title=${MESSAGES.viewSeat(ctx.seatName(id))}
					@click=${() => host.view.setPlayerId?.(id)}
				>
					👁 Switch
				</button>`;
		return html`<span class="waiting">… waiting</span>`;
	}
	if (!waiting.length && view.turn.currentPlayerId === id)
		return html`<span class="now">▶ now</span>`;
	if (!sandbox) return nothing;
	const check = ctx.availability('sandbox:takeTurn');
	const name = ctx.seatName(id);
	return html`<button
		type="button"
		class="give-turn"
		?disabled=${ctx.pending || check !== true}
		title=${check === true ? MESSAGES.giveTurn(name) : check}
		@click=${() =>
			ctx.edit('sandbox:takeTurn', { playerId: id, control: false }, () => {
				// You act for the seats you play: follow the turn there.
				if (sandbox.controlled.includes(id)) host.view.setPlayerId?.(id);
				return MESSAGES.turnGiven(name);
			})}
	>
		Give turn
	</button>`;
}

export function playersTab(ctx: TabContext) {
	const { view, sandbox, host } = ctx;
	if (!view) return html`<div class="empty">Waiting for the match…</div>`;
	const viewer = host.view.playerId();
	const overrides = ctx.snapshot.overrides;
	const acting = actingSeats(ctx);
	const rows = repeat(
		view.players,
		(p) => p.id,
		({ id }) => {
			const seat = host.view.seat?.(id);
			const name = ctx.seatName(id);
			const presence = overrides[`${NETWORK_OVERRIDES.presencePrefix}${id}`];
			const yours = sandbox?.controlled.includes(id) ?? false;
			const stalled =
				yours && viewer !== id && (view.turn.waitingFor ?? []).includes(id);
			return html`<tr
				class=${`${acting.includes(id) ? 'current' : ''}${stalled ? ' stalled' : ''}`}
				data-seat=${id}
			>
				<td class="center">
					<input
						type="radio"
						name="bd-view"
						aria-label=${MESSAGES.viewSeat(name)}
						title=${MESSAGES.viewSeat(name)}
						.checked=${viewer === id}
						?disabled=${!host.view.setPlayerId}
						@change=${() => host.view.setPlayerId?.(id)}
					/>
				</td>
				<td>
					<div class="seat">
						${avatar(seat?.avatar, name)}
						<span class="name" title=${id}>${name}</span>
						${
							typeof presence === 'string'
								? html`<span class="presence" data-status=${presence}
										>${presence}</span
									>`
								: nothing
						}
					</div>
				</td>
				<td>${playedBy(ctx, id)}</td>
				<td class="turn">${turnCell(ctx, id)}</td>
			</tr>`;
		},
	);
	const viewing =
		viewer === null
			? MESSAGES.viewingNobody
			: !sandbox || sandbox.controlled.includes(viewer)
				? MESSAGES.viewingYou(ctx.seatName(viewer))
				: MESSAGES.viewingBot(ctx.seatName(viewer));
	return section(
		ctx,
		{
			key: 'players:seats',
			title: 'Seats',
			hint: sandbox ? 'You act for “You” seats · 👁 picks the view' : undefined,
		},
		() => html`<table class="seats">
				<thead>
					<tr>
						<th class="center" title="Seat the game shows">👁</th>
						<th>Seat</th>
						<th>Played by</th>
						<th>Turn</th>
					</tr>
				</thead>
				<tbody>
					${rows}
				</tbody>
			</table>
			<div class="muted viewing">${viewing}</div>`,
	);
}
