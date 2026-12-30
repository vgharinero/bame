import { controllerOf } from '@bame/core';
import { html } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { NETWORK_OVERRIDES } from '../../network.js';
import type { TabContext } from '../context.js';
import { stepper } from '../forms.js';
import { seatOptionLabel } from './shared.js';

const PRESENCE = ['online', 'away', 'offline'] as const;
const MAX_LATENCY = 3000;

export function networkTab(ctx: TabContext) {
	const { store } = ctx;
	const overrides = ctx.snapshot.overrides;
	const latency = Number(overrides[NETWORK_OVERRIDES.latencyMs] ?? 0);
	const failNext = Number(overrides[NETWORK_OVERRIDES.failNext] ?? 0);
	const offline = overrides[NETWORK_OVERRIDES.offline] === true;
	const set = (key: string, value: unknown) => store.setOverride(key, value);
	const players = ctx.view?.players ?? [];
	return html`<div class="settings-card">
			<div class="card-body">
				<div class="card-row">
					<label class="card-label" for="bd-latency">${ctx.msg('network.latency')}</label>
					<span class="card-control">
						<input
							id="bd-latency"
							class="network-range"
							type="range"
							min="0"
							max=${MAX_LATENCY}
							step="50"
							.value=${live(String(latency))}
							@input=${(e: Event) => {
								const ms = Number((e.currentTarget as HTMLInputElement).value);
								set(NETWORK_OVERRIDES.latencyMs, ms > 0 ? ms : undefined);
							}}
						/>
						<span class="mono network-ms">${ctx.msg('network.ms', { ms: latency })}</span>
					</span>
				</div>
				<div class="card-row">
					<label class="card-label" for="bd-fail">${ctx.msg('network.failNext')}</label>
					<span class="card-control">
						${stepper(
							{
								key: NETWORK_OVERRIDES.failNext,
								label: ctx.msg('network.failNext'),
								type: 'number',
								optional: false,
								min: 0,
								max: 99,
								integer: true,
							},
							'bd-fail',
							ctx.msg('network.failNext'),
							failNext,
							(next) => {
								const n = Math.max(0, Math.min(99, Math.trunc(next ?? 0)));
								set(NETWORK_OVERRIDES.failNext, n > 0 ? n : undefined);
							},
							false,
						)}
						<span class="unit">${ctx.msg('network.saves')}</span>
					</span>
				</div>
				<div class="card-row">
					<label class="switch" for="bd-offline">
						<span class="card-label">${ctx.msg('network.offline')}</span>
						<input
							id="bd-offline"
							type="checkbox"
							role="switch"
							.checked=${live(offline)}
							@change=${(e: Event) =>
								set(
									NETWORK_OVERRIDES.offline,
									(e.currentTarget as HTMLInputElement).checked || undefined,
								)}
						/>
					</label>
				</div>
			</div>
		</div>
		<section class="group">
			<h3>${ctx.msg('network.presence')}</h3>
			<div class="settings-card">
				<div class="card-body">
					${players.map(({ id }) => {
						const key = `${NETWORK_OVERRIDES.presencePrefix}${controllerOf({ players }, id)}`;
						const value = overrides[key];
						const current = typeof value === 'string' ? value : '';
						return html`<div class="card-row">
							<span class="card-label ellipsis">${seatOptionLabel(ctx, id)}</span>
							<span class="card-control">
								<select
									aria-label=${ctx.msg('network.presenceOf', { seat: ctx.seatName(id) })}
									.value=${live(current)}
									@change=${(e: Event) => {
										const v = (e.currentTarget as HTMLSelectElement).value;
										set(key, v === '' ? undefined : v);
									}}
								>
									<option value="" .selected=${live(current === '')}>
										${ctx.msg('network.real')}
									</option>
									${PRESENCE.map(
										(status) =>
											html`<option value=${status} .selected=${live(current === status)}>
												${ctx.msg(`network.status.${status}`)}
											</option>`,
									)}
								</select>
							</span>
						</div>`;
					})}
				</div>
			</div>
		</section>
		<div class="row end network-actions">
			<button
				type="button"
				?disabled=${Object.keys(overrides).length === 0}
				@click=${() => store.resetOverrides()}
			>
				${ctx.msg('network.reset')}
			</button>
		</div>`;
}
