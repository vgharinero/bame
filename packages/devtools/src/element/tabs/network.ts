import { html } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { NETWORK_OVERRIDES } from '../../network.js';
import type { TabContext } from '../context.js';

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
	return html`<div class="grid">
			<label class="field" for="bd-latency"><span class="label">Latency</span></label>
			<span class="row">
				<input
					id="bd-latency"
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
				<span class="mono">${latency} ms</span>
			</span>
			<label class="field" for="bd-fail"><span class="label">Fail next</span></label>
			<span class="row">
				<input
					id="bd-fail"
					type="number"
					min="0"
					max="99"
					.value=${live(String(failNext))}
					@input=${(e: Event) => {
						const n = Number((e.currentTarget as HTMLInputElement).value);
						set(NETWORK_OVERRIDES.failNext, n > 0 ? n : undefined);
					}}
				/>
				<span class="muted">saves</span>
			</span>
			<label class="field" for="bd-offline"><span class="label">Offline</span></label>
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
		</div>
		<section class="group">
			<h3>presence</h3>
			${players.map(({ id }) => {
				const key = `${NETWORK_OVERRIDES.presencePrefix}${id}`;
				const value = overrides[key];
				return html`<div class="row">
					<span class="name">${ctx.seatName(id)}</span>
					<span class="spacer"></span>
					<select
						aria-label=${`Presence of ${ctx.seatName(id)}`}
						@change=${(e: Event) => {
							const v = (e.currentTarget as HTMLSelectElement).value;
							set(key, v === '' ? undefined : v);
						}}
					>
						<option value="" ?selected=${value === undefined}>real</option>
						${PRESENCE.map(
							(status) =>
								html`<option value=${status} ?selected=${value === status}>
									${status}
								</option>`,
						)}
					</select>
				</div>`;
			})}
		</section>
		<div class="row end">
			<button
				type="button"
				?disabled=${Object.keys(overrides).length === 0}
				@click=${() => store.resetOverrides()}
			>
				Reset network
			</button>
		</div>`;
}
