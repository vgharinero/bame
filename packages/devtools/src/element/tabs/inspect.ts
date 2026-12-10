import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { TabContext } from '../context.js';
import { short } from './history.js';
import { checkIcon, chevronIcon } from './shared.js';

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

const copyTimers = new WeakMap<object, ReturnType<typeof setTimeout>>();

function copy(ctx: TabContext, text: string, token: string) {
	void navigator.clipboard?.writeText(text).then(
		() => {
			const prev = copyTimers.get(ctx.ui);
			if (prev !== undefined) clearTimeout(prev);
			ctx.ui.inspect.copied = token;
			copyTimers.set(
				ctx.ui,
				setTimeout(() => {
					copyTimers.delete(ctx.ui);
					if (ctx.ui.inspect.copied !== token) return;
					ctx.ui.inspect.copied = null;
					ctx.invalidate();
				}, 1600),
			);
			ctx.invalidate();
		},
		() => undefined,
	);
}

function clearIcon() {
	return html`<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
		<line x1="4" y1="4" x2="12" y2="12" />
		<line x1="12" y1="4" x2="4" y2="12" />
	</svg>`;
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
			out.add('state');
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

const focusTimers = new WeakMap<object, ReturnType<typeof setTimeout>>();

function copyButtons(ctx: TabContext, path: Path, value: unknown) {
	const text = pathText(path);
	const pathToken = `path:${text}`;
	const valueToken = `value:${text}`;
	const copiedHere =
		ctx.ui.inspect.copied === pathToken || ctx.ui.inspect.copied === valueToken;
	return html`<span class=${`copy${copiedHere ? ' copied' : ''}`}>
		<button type="button" class="ghost" title=${ctx.msg('inspect.copyPath')} @click=${() => copy(ctx, text, pathToken)}>
			${ctx.ui.inspect.copied === pathToken ? checkIcon() : ctx.msg('inspect.path')}
		</button>
		<button
			type="button"
			class="ghost"
			title=${ctx.msg('inspect.copyValue')}
			@click=${() => copy(ctx, JSON.stringify(value, null, 2) ?? 'undefined', valueToken)}
		>
			${ctx.ui.inspect.copied === valueToken ? checkIcon() : ctx.msg('inspect.value')}
		</button>
	</span>`;
}

function jumpTo(ctx: TabContext, path: Path, branch: boolean) {
	const { inspect } = ctx.ui;
	inspect.query = '';
	inspect.changedOnly = false;
	for (let i = 1; i < path.length; i++)
		inspect.open.add(pathText(path.slice(0, i)));
	if (branch) inspect.open.add(pathText(path));
	const target = pathText(path);
	inspect.focusPath = target;
	inspect.focusedPath = target;
	const prev = focusTimers.get(ctx.ui);
	if (prev !== undefined) clearTimeout(prev);
	focusTimers.set(
		ctx.ui,
		setTimeout(() => {
			focusTimers.delete(ctx.ui);
			if (inspect.focusedPath !== target) return;
			inspect.focusedPath = null;
			ctx.invalidate();
		}, 1800),
	);
	ctx.invalidate();
}

function node(
	ctx: TabContext,
	key: string | number,
	value: unknown,
	path: Path,
	changed: Set<string>,
	changedOnly: boolean,
): TemplateResult | typeof nothing {
	const text = pathText(path);
	const isChanged = changed.has(text);
	if (changedOnly && !isChanged) return nothing;
	const mark = `${isChanged ? ' changed' : ''}${ctx.ui.inspect.focusedPath === text ? ' focused' : ''}`;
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
			${chevronIcon(11)}
			${keyLabel}
			<span class="muted">${Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}</span>
			${copyButtons(ctx, path, value)}
		</summary>
		${
			open
				? html`<div class="children">
						${entries
							.slice(0, MAX_CHILDREN)
							.map(([k, v]) =>
								node(ctx, k, v, [...path, k], changed, changedOnly),
							)}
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
	const changedOnly = inspect.changedOnly && changed.size > 0;
	const canCollapse =
		inspect.open.size > 1 ||
		(inspect.open.size === 1 && !inspect.open.has('state'));
	const matches = query ? search(root, query) : [];
	return html`<div class="inspect-tab">
		<div class="row inspect-bar">
			<div class="search-wrap">
				<input
					type="search"
					placeholder=${ctx.msg('inspect.search')}
					aria-label=${ctx.msg('inspect.searchLabel')}
					.value=${live(inspect.query)}
					@input=${(e: Event) => {
						inspect.query = (e.currentTarget as HTMLInputElement).value;
						ctx.invalidate();
					}}
				/>
				${
					inspect.query
						? html`<button
								type="button"
								class="ghost search-clear"
								aria-label=${ctx.msg('inspect.clearSearch')}
								title=${ctx.msg('inspect.clearSearch')}
								@click=${() => {
									inspect.query = '';
									ctx.invalidate();
								}}
							>
								${clearIcon()}
							</button>`
						: nothing
				}
			</div>
			${
				changed.size
					? html`<button
							type="button"
							class="inspect-btn"
							data-control="inspect-changed"
							aria-pressed=${String(changedOnly)}
							title=${ctx.msg('inspect.changedTitle')}
							@click=${() => {
								const next = !inspect.changedOnly;
								inspect.changedOnly = next;
								if (next) for (const path of changed) inspect.open.add(path);
								ctx.invalidate();
							}}
						>
							${ctx.msg('inspect.changed')}
						</button>`
					: nothing
			}
			<button
				type="button"
				class="inspect-btn"
				data-control="inspect-collapse"
				?disabled=${!canCollapse}
				title=${ctx.msg('inspect.collapseTitle')}
				@click=${() => {
					inspect.open = new Set(['state']);
					inspect.changedOnly = false;
					ctx.invalidate();
				}}
			>
				${ctx.msg('inspect.collapse')}
			</button>
			<button
				type="button"
				class="inspect-btn"
				data-control="inspect-copy-all"
				title=${ctx.msg('inspect.copyAllTitle')}
				@click=${() => copy(ctx, JSON.stringify(root, null, 2) ?? 'null', 'all')}
			>
				${
					inspect.copied === 'all'
						? html`${checkIcon()}<span>${ctx.msg('inspect.copiedShort')}</span>`
						: ctx.msg('inspect.copyAll')
				}
			</button>
		</div>
		<div class="tree mono">
			${
				query
					? html`<div class="muted inspect-matches">${ctx.msg('inspect.matches', { count: matches.length })}</div>
							${matches.map(({ path, value }) => {
								const text = pathText(path);
								return html`<div class=${`leaf${changed.has(text) ? ' changed' : ''}`}>
									<button
										type="button"
										class="ghost jump-path"
										title=${ctx.msg('inspect.jumpToNode')}
										@click=${() => jumpTo(ctx, path, isBranch(value))}
									>
										${text}
									</button><span class="muted">:</span>
									<span class=${`value ${typeof value}`}>${short(value)}</span>
									${copyButtons(ctx, path, value)}
								</div>`;
							})}`
					: Object.entries(root).map(([k, v]) =>
							node(ctx, k, v, [k], changed, changedOnly),
						)
			}
		</div>
	</div>`;
}
