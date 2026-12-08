const HOST = /* css */ `
:host {
	all: initial;
	--bd-bg: #111;
	--bd-surface: #1a1a1a;
	--bd-raised: #222;
	--bd-border: #2a2a2a;
	--bd-text: #e6e6e6;
	--bd-muted: #8a8a8a;
	--bd-accent: #4ade80;
	--bd-warn: #fbbf24;
	--bd-danger: #f87171;
	--bd-font: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
	--bd-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	position: fixed;
	inset: auto;
	z-index: 2147483000;
	font: 12.5px/1.4 var(--bd-font);
	color: var(--bd-text);
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.dock { position: fixed; display: flex; flex-direction: column; gap: 6px; }
.dock[data-corner='bottom-right'] { right: 12px; bottom: 12px; align-items: flex-end; }
.dock[data-corner='bottom-left'] { left: 12px; bottom: 12px; align-items: flex-start; }
.dock[data-corner='top-right'] { right: 12px; top: 12px; align-items: flex-end; }
.dock[data-corner='top-left'] { left: 12px; top: 12px; align-items: flex-start; }
.dock.dragging { transition: none; }
.dock.resizing { user-select: none; cursor: col-resize; }


.surface {
	background: var(--bd-bg);
	border: 1px solid var(--bd-border);
	border-radius: 8px;
	box-shadow: 0 8px 28px rgb(0 0 0 / 0.45);
	animation: bd-in 120ms ease-out;
}
@keyframes bd-in { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .surface { animation: none; } }

.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--bd-accent); flex: none; }
.dot[data-state='scrubbing'] { background: var(--bd-warn); }
.dot[data-state='offline'] { background: var(--bd-danger); }
.dot[data-state='finished'] { background: var(--bd-muted); }

/* Minimized pill */
.pill {
	display: flex;
	align-items: center;
	gap: 6px;
	padding: 4px 6px 4px 10px;
	border-radius: 999px;
	user-select: none;
	touch-action: none;
	cursor: grab;
}
.pill:active { cursor: grabbing; }
.pill .open { background: transparent; border: 0; padding: 0; font-weight: 600; display: flex; align-items: center; gap: 6px; cursor: inherit; }
.pill .badge { color: var(--bd-muted); font-variant-numeric: tabular-nums; }
.pill .badge.overrides { color: var(--bd-warn); border-radius: 999px; padding: 0 6px; }
.pill .sep { color: var(--bd-border); }

/* Panel: floating in a corner (width from the store, resizable) or docked to a side */
.panel {
	position: relative;
	width: min(var(--bd-width, 480px), calc(100vw - 24px));
	display: flex;
	flex-direction: column;
	overflow: hidden;
}
.panel.docked {
	position: fixed;
	top: 0;
	bottom: 0;
	width: min(var(--bd-width, 480px), 100vw);
	border-radius: 0;
	border-top: 0;
	border-bottom: 0;
	animation: none;
}
.panel.docked[data-side='right'] { right: 0; border-right: 0; }
.panel.docked[data-side='left'] { left: 0; border-left: 0; }
.panel.docked .content { flex: 1; max-height: none; }
.panel.docked ol.steps { max-height: 50vh; }
.resize {
	position: absolute;
	top: 0;
	bottom: 0;
	width: 6px;
	z-index: 1;
	cursor: col-resize;
	touch-action: none;
}
.panel[data-side='right'] .resize { left: 0; }
.panel[data-side='left'] .resize { right: 0; }
.resize:hover, .resize:focus-visible, .resizing .resize { background: color-mix(in srgb, var(--bd-accent) 35%, transparent); outline: none; }
.header {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 6px 6px 6px 10px;
	border-bottom: 1px solid var(--bd-border);
	background: var(--bd-surface);
	cursor: default;
}
.header .title { font-weight: 600; }
.header .context { color: var(--bd-muted); flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.header .controls { display: flex; gap: 2px; }
.header .controls button { width: 24px; padding: 2px 0; }
.tabs {
	display: flex;
	flex-wrap: wrap;
	gap: 0 2px;
	padding: 4px 6px 0;
	border-bottom: 1px solid var(--bd-border);
	background: var(--bd-surface);
}
.tabs button {
	border: 0;
	border-bottom: 2px solid transparent;
	border-radius: 0;
	background: transparent;
	color: var(--bd-muted);
	padding: 4px 6px 5px;
	white-space: nowrap;
	flex: none;
}
.tabs button[aria-selected='true'] { color: var(--bd-text); border-bottom-color: var(--bd-accent); }
.tabs button:hover:not([aria-selected='true']) { color: var(--bd-text); background: transparent; border-color: transparent; }
.global { padding: 5px 10px; border-bottom: 1px solid var(--bd-border); background: var(--bd-surface); }
.content { max-height: min(560px, calc(100vh - 170px)); overflow: auto; padding: 4px 10px 10px; }
.feedback { margin: 0; border-radius: 0; border: 0; border-top: 1px solid var(--bd-border); padding: 5px 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.feedback.notice { color: var(--bd-accent); background: var(--bd-surface); }
.panel.tall .content { max-height: calc(100vh - 110px); }
.empty { color: var(--bd-muted); padding: 12px 0; text-align: center; }


/* Players tab */
.segmented { display: inline-flex; }
.segmented button { border-radius: 0; padding: 1px 8px; }
.segmented button:first-child { border-radius: 5px 0 0 5px; }
.segmented button:last-child { border-radius: 0 5px 5px 0; margin-left: -1px; }
.segmented button[aria-pressed='true'] { background: color-mix(in srgb, var(--bd-accent) 22%, var(--bd-raised)); color: var(--bd-text); }
table.seats tr.stalled td { background: color-mix(in srgb, var(--bd-warn) 12%, transparent); }
table.seats td.turn { white-space: nowrap; }
.viewing { margin-top: 6px; }
table.seats { width: 100%; border-collapse: collapse; margin-top: 8px; }
table.seats th {
	text-align: left;
	font-weight: 500;
	color: var(--bd-muted);
	padding: 3px 4px;
	border-bottom: 1px solid var(--bd-border);
}
table.seats td { padding: 4px; border-bottom: 1px solid #1d1d1d; vertical-align: middle; }
table.seats tr.current td { background: color-mix(in srgb, var(--bd-accent) 7%, transparent); }
table.seats td.center, table.seats th.center { text-align: center; }
.seat { display: flex; align-items: center; gap: 6px; min-width: 0; }
.seat .avatar {
	width: 20px;
	height: 20px;
	border-radius: 50%;
	background: var(--bd-raised);
	border: 1px solid var(--bd-border);
	display: grid;
	place-items: center;
	font-size: 11px;
	overflow: hidden;
	flex: none;
}
.seat .avatar img { width: 100%; height: 100%; object-fit: cover; }
.seat .name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 120px; }
.seat .kind { color: var(--bd-muted); font-size: 11px; }
.presence { font-size: 10px; color: var(--bd-muted); }
.presence[data-status='online'] { color: var(--bd-accent); }
.presence[data-status='away'] { color: var(--bd-warn); }
.presence[data-status='offline'] { color: var(--bd-danger); }
.now { color: var(--bd-accent); font-weight: 600; }
.waiting { color: var(--bd-warn); }

/* Inspect tab */
.inspect-bar { margin: 6px 0; flex-wrap: nowrap; }
.grow { flex: 1; }
.tree { font-size: 11px; line-height: 1.55; }
.tree .children { padding-left: 12px; border-left: 1px solid var(--bd-border); margin-left: 3px; }
.tree summary { cursor: pointer; list-style: none; }
.tree summary::-webkit-details-marker { display: none; }
.tree summary::before { content: '▸ '; color: var(--bd-muted); }
.tree details[open] > summary::before { content: '▾ '; }
.tree .leaf { padding-left: 12px; }
.tree .key { color: #93c5fd; }
.tree .value.string { color: #fca5a5; }
.tree .value.number, .tree .value.boolean { color: #c4b5fd; }
.tree .changed > summary, .tree .leaf.changed { background: color-mix(in srgb, var(--bd-warn) 16%, transparent); }
.changed-legend { font-size: 11px; padding: 0 4px; border-radius: 3px; background: color-mix(in srgb, var(--bd-warn) 16%, transparent); }
.tree .copy { visibility: hidden; margin-left: 4px; }
.tree .leaf:hover > .copy, .tree summary:hover > .copy { visibility: visible; }
.tree .copy button { padding: 0 4px; font-size: 10px; line-height: 1.3; }


/* Pick pill */
.pick { display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 10px; }
.pick .target { color: var(--bd-accent); font-size: 14px; }
.pick .hint { color: var(--bd-muted); }

/* Scrub bar */
.scrub {
	display: flex;
	align-items: center;
	gap: 6px;
	padding: 6px 8px;
	width: min(520px, calc(100vw - 24px));
}
.scrub input[type='range'] { flex: 1; accent-color: var(--bd-warn); }
.scrub .position { font-variant-numeric: tabular-nums; color: var(--bd-muted); min-width: 52px; text-align: right; }

/* Actions and forms: label, controls and submit wrap instead of a fixed label column */
.subject { margin: 6px 0 2px; }
.action-row { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: 6px 0; }
.action-row .action-label { flex: 0 1 9em; min-width: 6em; overflow-wrap: anywhere; }
.action-row .controls { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; flex: 1 1 12em; min-width: 0; }
.action-row > button { margin-left: auto; }
.action-row.wide .action-label { flex-basis: 100%; }
.action-row.wide .controls { flex-basis: 100%; }
.action-row .controls > textarea { width: 100%; }
label.inline { display: inline-flex; gap: 4px; align-items: center; }
.reason { margin: -2px 0 6px; font-size: 11.5px; }
.stepper { display: inline-flex; align-items: center; }
.stepper input { width: 52px; text-align: center; }
.stepper button { padding: 0 6px; }
select.narrow { width: auto; }
.counts { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 4px 14px; width: 100%; }
.count { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
.count > .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.count.all input { width: 56px; }
button.confirm { border-color: var(--bd-danger); color: var(--bd-danger); }
.option + .option { margin-top: 4px; }
.option .hint { margin: 0 0 2px 24px; font-size: 11.5px; }
ul.scenarios { list-style: none; margin: 0; padding: 0; }
ul.scenarios li { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
ul.scenarios li + li { border-top: 1px solid #1d1d1d; }
.scenario-text { display: grid; flex: 1; min-width: 0; }
.seats-pick { display: flex; flex-wrap: wrap; }

/* Timeline */
ol.steps { list-style: none; margin: 6px 0; padding: 0; max-height: 220px; overflow: auto; border: 1px solid var(--bd-border); border-radius: 5px; }
.panel.tall ol.steps { max-height: 50vh; }
button.step {
	width: 100%;
	display: flex;
	gap: 6px;
	align-items: baseline;
	text-align: left;
	border: 0;
	border-radius: 0;
	background: transparent;
	white-space: nowrap;
	overflow: hidden;
}
button.step:hover:not(:disabled) { background: var(--bd-raised); border-color: transparent; }
button.step.active { background: color-mix(in srgb, var(--bd-warn) 14%, transparent); }
.diff {
	margin: 6px 0;
	padding: 6px 8px;
	max-height: 160px;
	overflow: auto;
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 5px;
	word-break: break-all;
}
.pick .error { margin: 0; }
`;

/** Plain controls and helper classes (`row`, `muted`, `check`, ...); also given to slotted content. */
const CONTROLS = /* css */ `
button, select, input, textarea {
	font: inherit;
	color: inherit;
}
button {
	background: var(--bd-raised);
	border: 1px solid var(--bd-border);
	border-radius: 5px;
	padding: 2px 8px;
	cursor: pointer;
	line-height: 1.5;
}
button:hover:not(:disabled) { border-color: #3a3a3a; background: #2a2a2a; }
button:disabled { opacity: 0.45; cursor: default; }
button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible {
	outline: 1px solid var(--bd-accent);
	outline-offset: 1px;
}
button.ghost { background: transparent; border-color: transparent; }
button.ghost:hover:not(:disabled) { background: var(--bd-raised); border-color: var(--bd-border); }
button.primary { border-color: color-mix(in srgb, var(--bd-accent) 55%, transparent); }
input[type='checkbox'], input[type='radio'] { accent-color: var(--bd-accent); margin: 0; }
.row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.row + .row { margin-top: 6px; }
.label { color: var(--bd-muted); min-width: 40px; }
.muted { color: var(--bd-muted); }
.mono { font-family: var(--bd-mono); font-size: 11.5px; }
.spacer { flex: 1; }
.error {
	margin-top: 8px;
	padding: 4px 8px;
	border: 1px solid color-mix(in srgb, var(--bd-danger) 45%, transparent);
	border-radius: 5px;
	color: var(--bd-danger);
	font-family: var(--bd-mono);
	font-size: 11.5px;
}
input[type='text'], input[type='number'], input[type='search'], select, textarea {
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 5px;
	padding: 2px 6px;
	min-width: 0;
}
select[multiple] { min-height: 64px; }
textarea { width: 100%; resize: vertical; }
.row.end { justify-content: flex-end; }
.grid { display: grid; grid-template-columns: auto 1fr; gap: 4px 8px; align-items: center; margin: 4px 0; }
.field { display: grid; gap: 2px; min-width: 0; }
.field .label { color: var(--bd-muted); }
.check, .switch { display: inline-flex; align-items: center; gap: 6px; margin-right: 8px; }
.switch { display: flex; padding: 2px 0; }
.notice { margin-top: 6px; color: var(--bd-accent); }
button.active, button[aria-pressed='true'] { border-color: var(--bd-accent); }
input[type='range'] { accent-color: var(--bd-accent); }
fieldset { display: grid; gap: 4px; min-width: 0; margin: 8px 0 0; padding: 0; border: 0; }
fieldset > button { justify-self: start; }
legend, h3 {
	margin: 0 0 4px;
	padding: 0;
	font-size: 11px;
	font-weight: 500;
	letter-spacing: 0.04em;
	text-transform: uppercase;
	color: var(--bd-muted);
}
p { margin: 0; }
.group { margin-top: 8px; }
.group + .group { border-top: 1px solid var(--bd-border); padding-top: 6px; }
details.group > summary { cursor: pointer; list-style: none; }
details.group > summary::-webkit-details-marker { display: none; }
details.group > summary h3::after { content: ' ▸'; }
details.group[open] > summary h3::after { content: ' ▾'; }
h3 { display: flex; gap: 8px; align-items: baseline; }
h3 .hint { text-transform: none; letter-spacing: 0; font-size: 11px; margin-left: auto; }
.button-list { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
`;

export const STYLES = HOST + CONTROLS;

/** Prefixes every selector of a flat stylesheet (no at-rules). */
function scope(css: string, prefix: string) {
	return css.replace(
		/([^{}]+)\{/g,
		(_, selectors: string) =>
			`\n${selectors
				.split(',')
				.map((selector) => `${prefix} ${selector.trim()}`)
				.join(', ')} {`,
	);
}

/** Document styles for light-DOM slot content, so game tools look like the panel. */
export const SLOTTED_STYLES = /* css */ `
bame-devtools > [slot] { font: 12.5px/1.4 var(--bd-font); color: var(--bd-text); }
${scope(CONTROLS, 'bame-devtools > [slot]')}`;
