import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from '../context.js';

import { short } from './history.js';

/** Children rendered per object/array before "… more". */
const MAX_CHILDREN = 200;
const MAX_MATCHES = 200;

type Path = readonly (string | number)[];

const pathText = (path: Path) =>
	path
		.map((key, i) =>
			typeof key === 'number' ? `[${key}]` : i === 0 ? key : `.${key}`,
		)
		.join('');

const isBranch = (value: unknown): value is object =>
	typeof value === 'object' && value !== null;

function copy(ctx: TabContext, text: string, what: string) {
	void navigator.clipboard?.writeText(text).then(
		() => {
			ctx.ui.notice = ctx.msg('inspect.copied', { what });
			ctx.invalidate();
		},
		() => undefined,
	);
}

/** What the arena shows, as one object: match fields plus its state. */
function rootOf(ctx: TabContext) {
	const view = ctx.shown;
	if (!view) return null;
	return {
		id: view.id,
		version: view.version,
		status: view.status,
		playerId: view.playerId,
		turn: view.turn,
		...(view.result ? { result: view.result } : {}),
		state: view.state,
	};
}

/** Paths (and their ancestors) changed by the shown step. */
function changedPaths(ctx: TabContext): Set<string> {
	const loaded = ctx.timeline;
	const out = new Set<string>();
	if (!loaded) return out;
	const { index } = ctx.snapshot.timeline;
	const step =
		ctx.snapshot.panelMode === 'scrubbing' && index !== null
			? index
			: loaded.timeline.length;
	if (step <= 0) return out;
	try {
		for (const diff of loaded.timeline.diff(step - 1, step)) {
			const path: (string | number)[] = ['state'];
			for (const key of diff.path) {
				path.push(key);
				out.add(pathText(path));
			}
		}
	} catch {
		// A broken step has nothing to compare.
	}
	return out;
}

function copyButtons(ctx: TabContext, path: Path, value: unknown) {
	const text = pathText(path);
	return html`<span class="copy">
		<button type="button" class="ghost" title=${ctx.msg('inspect.copyPath')} @click=${() => copy(ctx, text, text)}>
			${ctx.msg('inspect.path')}
		</button>
		<button
			type="button"
			class="ghost"
			title=${ctx.msg('inspect.copyValue')}
			@click=${() => copy(ctx, JSON.stringify(value, null, 2) ?? 'undefined', text)}
		>
			${ctx.msg('inspect.value')}
		</button>
	</span>`;
}

function node(
	ctx: TabContext,
	key: string | number,
	value: unknown,
	path: Path,
	changed: Set<string>,
): TemplateResult {
	const text = pathText(path);
	const mark = changed.has(text) ? ' changed' : '';
	const keyLabel = html`<span class="key">${key}</span>`;
	if (!isBranch(value))
		return html`<div class=${`leaf${mark}`} data-path=${text}>
			${keyLabel}<span class="muted">:</span>
			<span class=${`value ${typeof value}`}>${short(value)}</span>
			${copyButtons(ctx, path, value)}
		</div>`;
	const entries = Array.isArray(value)
		? value.map((v, i) => [i, v] as const)
		: Object.entries(value);
	const open = ctx.ui.inspect.open.has(text);
	return html`<details
		class=${`branch${mark}`}
		data-path=${text}
		.open=${open}
		@toggle=${(e: Event) => {
			e.stopPropagation();
			const now = (e.currentTarget as HTMLDetailsElement).open;
			if (now === ctx.ui.inspect.open.has(text)) return;
			if (now) ctx.ui.inspect.open.add(text);
			else ctx.ui.inspect.open.delete(text);
			ctx.invalidate();
		}}
	>
		<summary>
			${keyLabel}
			<span class="muted">${Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}</span>
			${copyButtons(ctx, path, value)}
		</summary>
		${
			open
				? html`<div class="children">
						${entries
							.slice(0, MAX_CHILDREN)
							.map(([k, v]) => node(ctx, k, v, [...path, k], changed))}
						${
							entries.length > MAX_CHILDREN
								? html`<div class="muted">${ctx.msg('history.moreDiffs', { count: entries.length - MAX_CHILDREN })}</div>`
								: nothing
						}
					</div>`
				: nothing
		}
	</details>`;
}

/** Flat matches of `query` in keys or primitive values. */
function search(root: unknown, query: string) {
	const needle = query.toLowerCase();
	const out: { path: Path; value: unknown }[] = [];
	const walk = (value: unknown, path: (string | number)[]) => {
		if (out.length >= MAX_MATCHES) return;
		const key = path[path.length - 1];
		const keyHit =
			key !== undefined && String(key).toLowerCase().includes(needle);
		if (!isBranch(value)) {
			if (keyHit || String(value).toLowerCase().includes(needle))
				out.push({ path: [...path], value });
			return;
		}
		if (keyHit) out.push({ path: [...path], value });
		const entries = Array.isArray(value)
			? value.map((v, i) => [i, v] as const)
			: Object.entries(value);
		for (const [k, v] of entries) walk(v, [...path, k]);
	};
	for (const [k, v] of Object.entries(root as object)) walk(v, [k]);
	return out;
}

export function inspectTab(ctx: TabContext) {
	const root = rootOf(ctx);
	if (!root)
		return html`<div class="empty">${ctx.msg('panel.waitingMatch')}</div>`;
	const { inspect } = ctx.ui;
	const query = inspect.query.trim();
	const changed = changedPaths(ctx);
	const source =
		ctx.snapshot.panelMode === 'scrubbing'
			? ctx.msg('inspect.step', { step: ctx.snapshot.timeline.index ?? '?' })
			: ctx.msg('inspect.live');
	const matches = query ? search(root, query) : [];
	return html`<div class="row inspect-bar">
			<input
				type="search"
				class="grow"
				placeholder=${ctx.msg('inspect.search')}
				aria-label=${ctx.msg('inspect.searchLabel')}
				.value=${live(inspect.query)}
				@input=${(e: Event) => {
					inspect.query = (e.currentTarget as HTMLInputElement).value;
					ctx.invalidate();
				}}
			/>
			<span class="muted">${source}</span>
			${changed.size ? html`<span class="changed-legend">${ctx.msg('inspect.changed')}</span>` : nothing}
		</div>
		<div class="tree mono">
			${
				query
					? html`<div class="muted">${ctx.msg('inspect.matches', { count: matches.length })}</div>
							${matches.map(
								({ path, value }) =>
									html`<div class=${`leaf${changed.has(pathText(path)) ? ' changed' : ''}`}>
										<span class="key">${pathText(path)}</span><span class="muted">:</span>
										<span class="value">${short(value)}</span>
										${copyButtons(ctx, path, value)}
									</div>`,
							)}`
					: Object.entries(root).map(([k, v]) => node(ctx, k, v, [k], changed))
			}
		</div>`;
}
