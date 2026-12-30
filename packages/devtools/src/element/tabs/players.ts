import { controllerOf } from '@bame/core';
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { NETWORK_OVERRIDES } from '../../network.js';
import type { TabContext } from '../context.js';
import { reasonText, section } from './shared.js';

const isUrl = (value: string) => /^(https?:|data:|blob:|\/)/.test(value);

function avatar(
	ctx: TabContext,
	text: string | undefined,
	name: string,
	presence: unknown,
) {
	const status = typeof presence === 'string' ? presence : null;
	const dot = status
		? html`<span
				class="presence-dot"
				data-status=${status}
				title=${`${ctx.msg('network.presence')}: ${ctx.msg(`network.status.${status as 'online' | 'away' | 'offline'}`)}`}
			></span>`
		: nothing;
	return html`<span class="avatar-wrap"
		><span class="avatar" aria-hidden="true"
			>${
				text && isUrl(text)
					? html`<img src=${text} alt="" />`
					: text || name.slice(0, 1).toUpperCase()
			}</span
		>${dot}</span
	>`;
}

/** Seats the game waits on right now (the current player when nobody else). */
export function actingSeats(ctx: TabContext): string[] {
	const { view } = ctx;
	if (!view || view.status !== 'active') return [];
	const waiting = view.turn.waitingFor ?? [];
	return waiting.length ? [...waiting] : [view.turn.currentPlayerId];
}

function applyControlled(
	ctx: TabContext,
	controlled: string[],
	message: string,
	preferredViewer?: string,
) {
	const { host, sandbox } = ctx;
	if (!sandbox) return;
	const viewer = host.view.playerId();
	const acting = actingSeats(ctx);
	ctx.edit('sandbox:control', { playerIds: controlled }, () => {
		const setView = host.view.setPlayerId;
		if (setView) {
			const actingControlled = acting.find((c) => controlled.includes(c));
			if (preferredViewer && controlled.includes(preferredViewer)) {
				if (
					acting.includes(preferredViewer) ||
					viewer === null ||
					!sandbox.controlled.includes(viewer)
				)
					setView(preferredViewer);
			} else if (
				ctx.ui.followTurn &&
				actingControlled &&
				viewer !== actingControlled &&
				!acting.includes(viewer ?? '')
			) {
				setView(actingControlled);
			} else if (viewer && !controlled.includes(viewer)) {
				const next = actingControlled ?? controlled[0];
				if (next) setView(next);
			} else if (
				(viewer === null || !sandbox.controlled.includes(viewer)) &&
				controlled.length > 0
			) {
				const next = actingControlled ?? controlled[0];
				if (next) setView(next);
			}
		}
		return message;
	});
}

/**
 * Change who plays a seat. The view follows so the game never stalls and you
 * never act for a bot: taking over a seat the game waits on (or while you
 * only spectate) views it; handing the viewed seat to a bot moves the view
 * to another seat you play, if any.
 */
export function setPlayedBy(ctx: TabContext, id: string, you: boolean) {
	const { sandbox } = ctx;
	if (!sandbox) return;
	const controlled = you
		? [...new Set([...sandbox.controlled, id])]
		: sandbox.controlled.filter((c) => c !== id);
	const name = ctx.seatName(id);
	applyControlled(
		ctx,
		controlled,
		ctx.msg(you ? 'players.nowYou' : 'players.nowBot', { seat: name }),
		you ? id : undefined,
	);
}

function playedBy(ctx: TabContext, id: string) {
	const { sandbox } = ctx;
	const seat = ctx.host.view.seat?.(id);
	if (!sandbox) {
		const role = seat?.bot
			? 'players.botSeat'
			: ctx.host.view.playerId() === id
				? 'players.you'
				: 'players.humanSeat';
		return html`<span class="seat-role">${ctx.msg(role)}</span>`;
	}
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

function turnBadge(ctx: TabContext, id: string) {
	const { view, sandbox, host } = ctx;
	if (!view || view.status !== 'active') return nothing;
	const waiting = view.turn.waitingFor ?? [];
	const yours = sandbox
		? sandbox.controlled.includes(id)
		: host.view.playerId() === id;
	if (waiting.includes(id))
		return html`<span
			class="turn-pill waiting"
			title=${ctx.msg('players.waitingTitle', { seat: ctx.seatName(id) })}
			>${ctx.msg(yours ? 'players.yours' : 'players.waiting')}</span
		>`;
	if (!waiting.length && view.turn.currentPlayerId === id)
		return html`<span
			class="turn-dot now"
			title=${ctx.msg('players.now')}
			aria-label=${ctx.msg('players.now')}
		></span>`;
	return nothing;
}

function actionCells(ctx: TabContext, id: string) {
	const { view, sandbox, host } = ctx;
	const viewer = host.view.playerId();
	const isViewed = viewer === id;
	const name = ctx.seatName(id);
	const yours = sandbox?.controlled.includes(id) ?? false;
	const waiting = view?.turn.waitingFor ?? [];
	const urgent = yours && !isViewed && waiting.includes(id);
	const viewButton = host.view.setPlayerId
		? html`<button
				type="button"
				class=${`view-btn${isViewed ? ' active' : ' ghost'}${urgent ? ' urgent' : ''}`}
				data-view-seat=${id}
				aria-pressed=${String(isViewed)}
				aria-label=${ctx.msg('players.viewSeat', { seat: name })}
				title=${ctx.msg('players.viewSeat', { seat: name })}
				@click=${() => host.view.setPlayerId?.(id)}
			>
				${ctx.msg(isViewed ? 'players.viewing' : 'players.view')}
			</button>`
		: isViewed
			? html`<span class="seat-role">${ctx.msg('players.viewing')}</span>`
			: nothing;
	const isCurrent =
		view?.status === 'active' &&
		!waiting.length &&
		view.turn.currentPlayerId === id;
	const showGiveTurn =
		Boolean(sandbox) &&
		view?.status === 'active' &&
		!isCurrent &&
		!waiting.includes(id);
	const check = ctx.availability('sandbox:takeTurn');
	const giveTurnButton = showGiveTurn
		? html`<button
				type="button"
				class="give-turn"
				?disabled=${ctx.pending || check !== true}
				title=${check === true ? ctx.msg('players.giveTurnTitle', { seat: name }) : reasonText(ctx, check)}
				@click=${() =>
					ctx.edit('sandbox:takeTurn', { playerId: id, control: false }, () => {
						// You act for the seats you play: follow the turn there.
						if (sandbox?.controlled.includes(id)) host.view.setPlayerId?.(id);
						return ctx.msg('players.turnGiven', { seat: name });
					})}
			>
				${ctx.msg('players.giveTurn')}
			</button>`
		: nothing;
	return html`<div class="row">${giveTurnButton}${viewButton}</div>`;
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
			const presence =
				overrides[
					`${NETWORK_OVERRIDES.presencePrefix}${controllerOf(view, id)}`
				];
			const yours = sandbox ? sandbox.controlled.includes(id) : viewer === id;
			const stalled =
				Boolean(sandbox) &&
				yours &&
				viewer !== id &&
				(view.turn.waitingFor ?? []).includes(id);
			return html`<tr
				class=${`${acting.includes(id) ? 'current' : ''}${stalled ? ' stalled' : ''}`}
				data-seat=${id}
			>
				<td>
					<div class="seat">
						${avatar(ctx, seat?.avatar, name, presence)}
						<div class="seat-info">
							<span class="name" title=${id}>${name}</span>
							${turnBadge(ctx, id)}
						</div>
					</div>
				</td>
				<td>${playedBy(ctx, id)}</td>
				<td class="actions">${actionCells(ctx, id)}</td>
			</tr>`;
		},
	);
	const controlCheck = ctx.availability('sandbox:control');
	const controlDisabled = ctx.pending || controlCheck !== true;
	const allIds = view.players.map((p) => p.id);
	const allYou =
		Boolean(sandbox) && allIds.every((id) => sandbox!.controlled.includes(id));
	const allBot = Boolean(sandbox) && sandbox!.controlled.length === 0;
	return section(
		ctx,
		{
			key: 'players:seats',
			title: ctx.msg('players.seats'),
		},
		() => html`${
			sandbox && allIds.length > 1
				? html`<div class="players-toolbar">
						${
							host.view.setPlayerId
								? html`<label
										class="follow"
										title=${ctx.msg('players.followTurnTitle')}
									>
										<input
											type="checkbox"
											data-control="follow-turn"
											.checked=${ctx.ui.followTurn}
											@change=${(e: Event) => {
												ctx.ui.followTurn = (
													e.currentTarget as HTMLInputElement
												).checked;
												ctx.invalidate();
											}}
										/>
										<span>${ctx.msg('players.followTurn')}</span>
									</label>`
								: html`<span></span>`
						}
						<span class="quick">
							<button
								type="button"
								data-control="all-you"
								?disabled=${controlDisabled || allYou}
								@click=${() =>
									applyControlled(
										ctx,
										allIds,
										ctx.msg('players.allYou'),
										acting.find((id) => allIds.includes(id)) ??
											viewer ??
											allIds[0],
									)}
							>
								${ctx.msg('players.allYou')}
							</button>
							<button
								type="button"
								data-control="all-bot"
								?disabled=${controlDisabled || allBot}
								@click=${() =>
									applyControlled(ctx, [], ctx.msg('players.allBot'))}
							>
								${ctx.msg('players.allBot')}
							</button>
						</span>
					</div>`
				: nothing
		}
			<table class="seats">
				<thead>
					<tr>
						<th>${ctx.msg('players.seat')}</th>
						<th>${ctx.msg('players.playedBy')}</th>
						<th class="right">${ctx.msg('players.actionsColumn')}</th>
					</tr>
				</thead>
				<tbody>
					${rows}
				</tbody>
			</table>`,
	);
}
