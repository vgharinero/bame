import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { NETWORK_OVERRIDES } from '../../network.js';
import type { TabContext } from '../context.js';
import { reasonText, section } from './shared.js';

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
		return ctx.msg(you ? 'players.nowYou' : 'players.nowBot', { seat: name });
	});
}

function playedBy(ctx: TabContext, id: string) {
	const { sandbox } = ctx;
	const seat = ctx.host.view.seat?.(id);
	if (!sandbox)
		return html`<span class="muted"
			>${ctx.msg(seat?.bot ? 'players.botSeat' : 'players.humanSeat')}</span
		>`;
	const you = sandbox.controlled.includes(id);
	const check = ctx.availability('sandbox:control');
	const disabled = ctx.pending || check !== true;
	const name = ctx.seatName(id);
	return html`<span
		class="segmented"
		role="group"
		aria-label=${ctx.msg('players.whoPlays', { seat: name })}
		title=${check === true ? ctx.msg('players.whoPlays', { seat: name }) : reasonText(ctx, check)}
	>
		<button
			type="button"
			data-played-by="bot"
			aria-pressed=${String(!you)}
			?disabled=${disabled}
			@click=${() => you && setPlayedBy(ctx, id, false)}
		>
			${ctx.msg('players.bot')}
		</button>
		<button
			type="button"
			data-played-by="you"
			aria-pressed=${String(you)}
			?disabled=${disabled}
			@click=${() => !you && setPlayedBy(ctx, id, true)}
		>
			${ctx.msg('players.you')}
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
			return html`<span class="waiting yours">${ctx.msg('players.yours')}</span>
				<button
					type="button"
					class="switch-view"
					title=${ctx.msg('players.viewSeat', { seat: ctx.seatName(id) })}
					@click=${() => host.view.setPlayerId?.(id)}
				>
					${ctx.msg('players.switch')}
				</button>`;
		return html`<span class="waiting">${ctx.msg('players.waiting')}</span>`;
	}
	if (!waiting.length && view.turn.currentPlayerId === id)
		return html`<span class="now">${ctx.msg('players.now')}</span>`;
	if (!sandbox) return nothing;
	const check = ctx.availability('sandbox:takeTurn');
	const name = ctx.seatName(id);
	return html`<button
		type="button"
		class="give-turn"
		?disabled=${ctx.pending || check !== true}
		title=${check === true ? ctx.msg('players.giveTurnTitle', { seat: name }) : reasonText(ctx, check)}
		@click=${() =>
			ctx.edit('sandbox:takeTurn', { playerId: id, control: false }, () => {
				// You act for the seats you play: follow the turn there.
				if (sandbox.controlled.includes(id)) host.view.setPlayerId?.(id);
				return ctx.msg('players.turnGiven', { seat: name });
			})}
	>
		${ctx.msg('players.giveTurn')}
	</button>`;
}

export function playersTab(ctx: TabContext) {
	const { view, sandbox, host } = ctx;
	if (!view)
		return html`<div class="empty">${ctx.msg('panel.waitingMatch')}</div>`;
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
						aria-label=${ctx.msg('players.viewSeat', { seat: name })}
						title=${ctx.msg('players.viewSeat', { seat: name })}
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
										>${ctx.msg(`network.status.${presence as 'online' | 'away' | 'offline'}`)}</span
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
			? ctx.msg('players.viewingNobody')
			: ctx.msg(
					!sandbox || sandbox.controlled.includes(viewer)
						? 'players.viewingYou'
						: 'players.viewingBot',
					{ seat: ctx.seatName(viewer) },
				);
	return section(
		ctx,
		{
			key: 'players:seats',
			title: ctx.msg('players.seats'),
			hint: sandbox ? ctx.msg('players.seatsHint') : undefined,
		},
		() => html`<table class="seats">
				<thead>
					<tr>
						<th class="center" title=${ctx.msg('players.viewColumn')}>👁</th>
						<th>${ctx.msg('players.seat')}</th>
						<th>${ctx.msg('players.playedBy')}</th>
						<th>${ctx.msg('players.turn')}</th>
					</tr>
				</thead>
				<tbody>
					${rows}
				</tbody>
			</table>
			<div class="muted viewing">${viewing}</div>`,
	);
}
