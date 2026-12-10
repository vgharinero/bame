const HOST = /* css */ `
:host {
	all: initial;
	--bd-bg: #111317;
	--bd-surface: #171a21;
	--bd-raised: #20242e;
	--bd-hover: #292f3c;
	--bd-border: #2c3240;
	--bd-border-subtle: #1e222b;
	--bd-text: #e8ecf2;
	--bd-muted: #8d96a5;
	--bd-accent: #7c8cff;
	--bd-live: #34d399;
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
*::-webkit-scrollbar { width: 6px; height: 6px; }
*::-webkit-scrollbar-track { background: transparent; }
*::-webkit-scrollbar-thumb { background: var(--bd-border); border-radius: 999px; }
*::-webkit-scrollbar-thumb:hover { background: #3d4557; }
*::-webkit-scrollbar-corner { background: transparent; }
@supports not selector(::-webkit-scrollbar) {
	* { scrollbar-width: thin; scrollbar-color: var(--bd-border) transparent; }
}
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

.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--bd-live); flex: none; }
.dot[data-state='scrubbing'] { background: var(--bd-warn); }
.dot[data-state='offline'] { background: var(--bd-danger); }
.dot[data-state='finished'] { background: var(--bd-muted); }

.brand {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	font-size: 13px;
	font-weight: 600;
	line-height: 1.1;
	color: var(--bd-text);
	flex: none;
}

/* Minimized pill */
.pill {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	height: 28px;
	padding: 0 12px;
	border-radius: 999px;
	user-select: none;
	touch-action: none;
	cursor: grab;
}
.pill:hover { border-color: #3d4557; }
.pill:active { cursor: grabbing; }
.pill .open {
	height: 100%;
	background: transparent;
	border: 0;
	border-radius: 999px;
	padding: 0;
	cursor: inherit;
}
.pill .open:hover:not(:disabled) { background: transparent; border-color: transparent; }
.pill .badge {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	color: var(--bd-muted);
	font-size: 12px;
	font-variant-numeric: tabular-nums;
	line-height: 1.2;
}
.pill .badge.overrides {
	height: 100%;
	border: 0;
	border-radius: 4px;
	padding: 0;
	background: transparent;
	color: var(--bd-warn);
	font-weight: 500;
}
.pill .badge.overrides:hover:not(:disabled) {
	background: transparent;
	border-color: transparent;
	filter: brightness(1.18);
}
.pill .sep { width: 1px; height: 12px; background: var(--bd-border); flex: none; }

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
	display: grid;
	grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);
	align-items: center;
	gap: 10px;
	padding: 12px 12px 11px 16px;
	border-bottom: 1px solid var(--bd-border-subtle);
	background: var(--bd-surface);
	cursor: default;
}
.header .brand { justify-self: start; }
.header .header-meta {
	justify-self: center;
	display: flex;
	align-items: center;
	gap: 6px;
	min-width: 0;
	max-width: 100%;
}
.header .mode {
	font-size: 10px;
	font-weight: 600;
	letter-spacing: 0.04em;
	text-transform: uppercase;
	color: var(--bd-muted);
	background: var(--bd-raised);
	border: 1px solid var(--bd-border);
	border-radius: 4px;
	padding: 1px 5px;
	line-height: 1.3;
	flex: none;
}
.header .context {
	color: #b4bdcc;
	font-size: 12px;
	min-width: 0;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.header .controls { justify-self: end; display: flex; align-items: center; gap: 2px; }
.header .controls button {
	display: inline-grid;
	place-items: center;
	width: 24px;
	height: 24px;
	padding: 0;
	color: var(--bd-muted);
}
.header .controls button:hover:not(:disabled) { color: var(--bd-text); }
.header .controls button[aria-pressed='true'] { color: var(--bd-accent); }
.tabs {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	padding: 8px 14px;
	border-bottom: 1px solid var(--bd-border);
	background: var(--bd-surface);
}
.tabs button {
	border: 1px solid transparent;
	border-radius: 6px;
	background: transparent;
	color: var(--bd-muted);
	padding: 4px 9px;
	font-size: 12px;
	white-space: nowrap;
	flex: none;
}
.tabs button[aria-selected='true'] {
	color: var(--bd-text);
	background: var(--bd-raised);
	border-color: var(--bd-border);
	font-weight: 500;
}
.tabs button:hover:not([aria-selected='true']):not(:disabled) {
	color: var(--bd-text);
	background: color-mix(in srgb, var(--bd-raised) 55%, transparent);
	border-color: transparent;
}
.global {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 12px;
	border-top: 1px solid var(--bd-border);
	background: var(--bd-surface);
	font-size: 11.5px;
	min-width: 0;
}
.global button {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 5px;
	height: 26px;
	padding: 0 9px;
	font-size: 11.5px;
	line-height: 1;
	flex: none;
}
.global.paused {
	background: color-mix(in srgb, var(--bd-warn) 5%, var(--bd-surface));
	border-top-color: color-mix(in srgb, var(--bd-warn) 25%, var(--bd-border));
}
.global button[data-control='pause'][aria-pressed='true'] {
	border-color: color-mix(in srgb, var(--bd-warn) 45%, var(--bd-border));
	color: var(--bd-warn);
	background: color-mix(in srgb, var(--bd-warn) 10%, var(--bd-raised));
}
.global .bot-status,
.global .feedback.notice {
	flex: 1;
	min-width: 0;
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 6px;
	font-size: 11.5px;
	font-variant-numeric: tabular-nums;
	border: 0;
	padding: 0;
	margin: 0;
	background: transparent;
}
.global .bot-status { color: var(--bd-muted); font-size: 11px; }
.global .bot-status.paused { color: var(--bd-warn); font-weight: 500; }
.global .feedback.notice {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 5px;
	color: var(--bd-muted);
}
.global .feedback.notice span {
	min-width: 0;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.global .feedback.notice svg { color: var(--bd-live); flex: none; }
.global .step-dot {
	width: 6px;
	height: 6px;
	border-radius: 50%;
	background: var(--bd-warn);
	flex: none;
}
.content > .group:first-child { margin-top: 0; }
.content { max-height: min(560px, calc(100vh - 170px)); overflow: auto; padding: 14px 16px 18px; }
.content:has(> .history-tab),
.content:has(> .inspect-tab) { display: flex; flex-direction: column; overflow: hidden; }
.feedback { margin: 0; border-radius: 0; border: 0; border-top: 1px solid var(--bd-border); padding: 7px 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.feedback.error { display: flex; align-items: center; gap: 5px; }
.feedback.error svg { color: var(--bd-danger); flex: none; }
.feedback.notice { display: flex; align-items: center; gap: 5px; color: var(--bd-live); background: var(--bd-surface); }
.feedback.notice svg { flex: none; }
.panel.tall { height: calc(100vh - 24px); }
.panel.tall .content { flex: 1; max-height: none; }
@media (max-width: 640px) {
	.panel:not(.tall) .content { max-height: max(180px, calc(52vh - 136px)); }
	.panel:not(.tall) ol.steps { max-height: 24vh; }
}
.empty { color: var(--bd-muted); padding: 12px 0; text-align: center; }


/* Players tab */
.players-toolbar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	flex-wrap: wrap;
	margin-bottom: 10px;
}
.players-toolbar .follow {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	font-size: 12px;
	color: var(--bd-text);
	cursor: pointer;
}
.players-toolbar .quick { display: inline-flex; gap: 6px; }
.players-toolbar .quick button { padding: 2px 8px; font-size: 11.5px; }
.segmented {
	display: inline-grid;
	grid-auto-flow: column;
	grid-auto-columns: 1fr;
	flex: none;
	padding: 2px;
	gap: 2px;
	background: var(--bd-bg);
	border: 1px solid var(--bd-border);
	border-radius: 6px;
}
.segmented button {
	border: 0;
	border-radius: 4px;
	padding: 2px 8px;
	font-size: 11.5px;
	background: transparent;
	color: var(--bd-muted);
}
.segmented button:hover:not(:disabled):not([aria-pressed='true']) {
	background: color-mix(in srgb, var(--bd-raised) 60%, transparent);
	color: var(--bd-text);
}
.segmented button[aria-pressed='true'] {
	background: color-mix(in srgb, var(--bd-accent) 20%, var(--bd-raised));
	color: var(--bd-text);
}
table.seats tr.stalled td { background: color-mix(in srgb, var(--bd-warn) 12%, transparent); }
table.seats td.actions { text-align: right; }
table.seats td.actions .row { justify-content: flex-end; gap: 4px; flex-wrap: wrap; }
table.seats { width: 100%; border-collapse: collapse; margin-top: 4px; }
table.seats th {
	text-align: left;
	font-weight: 500;
	color: var(--bd-muted);
	padding: 6px 4px;
	border-bottom: 1px solid var(--bd-border);
	font-size: 11.5px;
}
table.seats th:first-child, table.seats td:first-child { padding-left: 8px; }
table.seats th:last-child, table.seats td:last-child { padding-right: 8px; }
table.seats th.right { text-align: right; }
table.seats td { padding: 7px 4px; border-bottom: 1px solid var(--bd-border-subtle); vertical-align: middle; }
table.seats tr.current td { background: color-mix(in srgb, var(--bd-accent) 7%, transparent); }
table.seats td.center, table.seats th.center { text-align: center; }
.seat { display: flex; align-items: center; gap: 7px; min-width: 0; }
.seat .avatar-wrap { position: relative; display: inline-flex; flex: none; }
.seat .avatar {
	width: 20px;
	height: 20px;
	border-radius: 50%;
	background: var(--bd-raised);
	border: 1px solid var(--bd-border);
	display: grid;
	place-items: center;
	font-size: 10.5px;
	overflow: hidden;
	flex: none;
}
.seat .avatar img { width: 100%; height: 100%; object-fit: cover; }
.seat .presence-dot {
	position: absolute;
	right: -2px;
	bottom: -2px;
	width: 8px;
	height: 8px;
	border-radius: 50%;
	border: 1.5px solid var(--bd-bg);
	box-sizing: border-box;
}
.seat .presence-dot[data-status='online'] { background: var(--bd-live); }
.seat .presence-dot[data-status='away'] { background: var(--bd-warn); }
.seat .presence-dot[data-status='offline'] {
	background: var(--bd-bg);
	box-shadow: inset 0 0 0 1.5px var(--bd-muted);
}
.seat .seat-info { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
.seat .name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; font-weight: 500; }
.seat-role {
	display: inline-flex;
	align-items: center;
	padding: 1px 7px;
	border-radius: 999px;
	font-size: 11px;
	color: var(--bd-muted);
	background: var(--bd-raised);
	border: 1px solid var(--bd-border);
}
.turn-dot {
	width: 8px;
	height: 8px;
	border-radius: 50%;
	flex: none;
}
.turn-dot.now {
	background: var(--bd-accent);
}
.turn-pill {
	display: inline-flex;
	align-items: center;
	padding: 1px 6px;
	border-radius: 999px;
	font-size: 10.5px;
	font-weight: 600;
	line-height: 1.3;
	flex: none;
}
.turn-pill.now {
	color: var(--bd-accent);
	background: color-mix(in srgb, var(--bd-accent) 14%, transparent);
	border: 1px solid color-mix(in srgb, var(--bd-accent) 36%, transparent);
}
.turn-pill.waiting {
	color: var(--bd-warn);
	background: color-mix(in srgb, var(--bd-warn) 14%, transparent);
	border: 1px solid color-mix(in srgb, var(--bd-warn) 36%, transparent);
}
button.view-btn {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 8px;
	font-size: 11.5px;
	color: var(--bd-muted);
}
button.view-btn:hover:not(:disabled) { color: var(--bd-text); }
button.view-btn[aria-pressed='true'] {
	color: var(--bd-text);
	background: color-mix(in srgb, var(--bd-accent) 18%, var(--bd-raised));
	border-color: color-mix(in srgb, var(--bd-accent) 55%, transparent);
}
button.view-btn.urgent {
	color: var(--bd-warn);
	border-color: color-mix(in srgb, var(--bd-warn) 55%, transparent);
}
button.give-turn { padding: 2px 8px; font-size: 11.5px; }

/* Inspect tab */
.inspect-tab { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; gap: 12px; }
.inspect-bar { margin: 0; flex-wrap: wrap; flex: none; gap: 6px; }
.search-wrap { position: relative; display: flex; align-items: center; flex: 1 1 150px; min-width: 120px; }
.search-wrap input[type='search'] { width: 100%; padding-right: 26px; }
.search-wrap input[type='search']::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; }
.search-clear {
	position: absolute;
	right: 4px;
	display: inline-grid;
	place-items: center;
	width: 20px;
	height: 20px;
	padding: 0;
	color: var(--bd-muted);
}
.search-clear:hover:not(:disabled) { color: var(--bd-text); border-color: transparent; }
.inspect-btn {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	height: 26px;
	padding: 0 9px;
	font-size: 11.5px;
	line-height: 1;
	flex: none;
}
.inspect-btn svg { color: var(--bd-live); flex: none; }
.inspect-btn[aria-pressed='true'] {
	color: var(--bd-warn);
	background: color-mix(in srgb, var(--bd-warn) 12%, var(--bd-raised));
	border-color: color-mix(in srgb, var(--bd-warn) 45%, var(--bd-border));
}
.grow { flex: 1; }
.tree {
	font-size: 11.5px;
	line-height: 1.55;
	flex: 1 1 auto;
	min-height: 120px;
	overflow: auto;
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 6px;
	padding: 10px 12px;
}
.inspect-matches { margin-bottom: 6px; font-family: var(--bd-font); font-size: 11px; }
.tree .children { padding-left: 12px; border-left: 1px solid var(--bd-border); margin-left: 3px; }
.tree summary, .tree .leaf { position: relative; border-radius: 4px; padding-right: 4px; }
.tree summary { display: flex; align-items: center; gap: 3px; cursor: pointer; list-style: none; }
.tree summary:hover, .tree .leaf:hover { background: color-mix(in srgb, var(--bd-raised) 55%, transparent); }
.tree summary::-webkit-details-marker { display: none; }
.tree details[open] > summary > .chevron { transform: rotate(90deg); }
.tree .leaf { padding-left: 14px; }
.tree .jump-path {
	display: inline-flex;
	justify-content: flex-start;
	padding: 0 2px;
	margin-left: -2px;
	font-size: inherit;
	line-height: inherit;
	color: #93c5fd;
	text-align: left;
}
.tree .jump-path:hover { text-decoration: underline; background: transparent; border-color: transparent; }
.tree .key { color: #93c5fd; }
.tree .value.string { color: #fca5a5; }
.tree .value.number, .tree .value.boolean { color: #c4b5fd; }
.tree .changed > summary, .tree .leaf.changed { background: color-mix(in srgb, var(--bd-warn) 16%, transparent); }
.tree .focused > summary, .tree .leaf.focused {
	background: color-mix(in srgb, var(--bd-accent) 18%, transparent);
	box-shadow: inset 2px 0 0 var(--bd-accent);
}
.tree .copy {
	display: none;
	position: absolute;
	right: 2px;
	top: 1px;
	align-items: center;
	gap: 3px;
	background: var(--bd-raised);
	border: 1px solid var(--bd-border);
	border-radius: 4px;
	padding: 1px 2px;
	box-shadow: 0 2px 6px rgb(0 0 0 / 0.45);
}
.tree .leaf:hover > .copy,
.tree summary:hover > .copy,
.tree .copy.copied { display: inline-flex; }
.tree .copy button {
	display: inline-flex;
	align-items: center;
	padding: 0 5px;
	font-size: 10px;
	line-height: 1.4;
}
.tree .copy button svg { color: var(--bd-live); }


/* Pick pill */
.pick { display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 10px; }
.pick .target { display: inline-flex; align-items: center; color: var(--bd-accent); }
.pick .hint { color: var(--bd-muted); }

/* Scrub bar */
.scrub {
	display: flex;
	align-items: center;
	gap: 6px;
	padding: 7px 10px;
	width: min(560px, calc(100vw - 24px));
	background: var(--bd-surface);
}
.scrub.docked-scrub {
	width: 100%;
	flex-direction: column;
	align-items: stretch;
	gap: 7px;
	padding: 8px 16px 9px;
	border-top: 1px solid var(--bd-border);
}
.scrub .scrub-track,
.scrub .scrub-actions {
	display: flex;
	align-items: center;
	gap: 6px;
	min-width: 0;
}
.scrub .scrub-actions button,
.scrub.surface button { padding: 3px 9px; font-size: 11.5px; }
.scrub button.icon-btn {
	display: inline-grid;
	place-items: center;
	width: 24px;
	height: 24px;
	padding: 0;
	color: var(--bd-muted);
	flex: none;
}
.scrub button.icon-btn:hover:not(:disabled) { color: var(--bd-text); }
.scrub button.icon-btn[aria-pressed='true'] { color: var(--bd-accent); }
.scrub .scrub-speed {
	font-variant-numeric: tabular-nums;
	font-size: 11px;
	color: var(--bd-muted);
	padding: 2px 7px;
	min-width: 34px;
}
.scrub input[type='range'] { flex: 1; min-width: 60px; accent-color: var(--bd-accent); }
.scrub .position { font-variant-numeric: tabular-nums; font-size: 11.5px; color: var(--bd-muted); min-width: 44px; text-align: right; flex: none; }

/* Edit/Rules layout containers specific to panel shadow DOM */
.subject {
	display: flex;
	align-items: center;
	gap: 8px;
	margin: 0 0 12px;
}
details.group .subject { margin: 2px 0 4px; }
.subject label { font-size: 12px; color: var(--bd-muted); white-space: nowrap; }
.edit-group { display: flex; flex-direction: column; gap: 10px; }
.edit-group .button-list { margin: 0; gap: 6px; align-items: flex-start; }
.edit-group > .group.subgroup { margin-top: 2px; }
.edit-group > .group.subgroup > h3 { margin-bottom: 6px; }
.card-row input[type='range'] { width: 148px; accent-color: var(--bd-accent); }
.quick-action { display: inline-flex; flex-direction: column; align-items: flex-start; }
.network-range { width: 132px; accent-color: var(--bd-accent); }
.network-ms { min-width: 48px; text-align: right; font-variant-numeric: tabular-nums; color: var(--bd-muted); font-size: 11.5px; }
.card-label.ellipsis { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.network-actions { margin-top: 12px; }
ul.scenarios {
	list-style: none;
	margin: 0;
	padding: 0;
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 6px;
}
ul.scenarios li { display: flex; align-items: center; gap: 10px; padding: 8px 10px; }
ul.scenarios li + li { border-top: 1px solid var(--bd-border-subtle); }
ul.scenarios li label.switch { width: 100%; justify-content: space-between; gap: 10px; padding: 0; margin: 0; cursor: pointer; }
ul.scenarios li.option-field { display: block; }
.scenario-text { display: grid; gap: 2px; flex: 1; min-width: 0; }
.scenario-title { font-size: 12px; font-weight: 500; color: var(--bd-text); }
.scenario-desc { font-size: 11px; line-height: 1.35; color: var(--bd-muted); }
ul.scenarios button,
.states-actions button { padding: 3px 10px; font-size: 11.5px; flex: none; }
.seats-pick { display: flex; flex-wrap: wrap; }

/* Timeline */
.history-tab { display: flex; flex-direction: column; gap: 18px; flex: 1 1 auto; min-height: 0; }
.history-tab > .group { margin-top: 0; padding-top: 0; display: flex; flex-direction: column; min-height: 0; }
.history-tab [data-section='history:steps'] { flex: 1 1 auto; }
.history-tab [data-section='history:diff'] { flex: 0 1 40%; }
ol.steps {
	list-style: none;
	margin: 0;
	padding: 0;
	flex: 0 1 auto;
	min-height: 84px;
	overflow: auto;
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 6px;
}
ol.steps li + li { border-top: 1px solid var(--bd-border-subtle); }
button.step {
	width: 100%;
	display: flex;
	gap: 8px;
	align-items: baseline;
	justify-content: flex-start;
	padding: 5px 10px;
	text-align: left;
	border: 0;
	border-radius: 0;
	background: transparent;
	font-size: 12px;
	line-height: 1.4;
	white-space: nowrap;
	overflow: hidden;
}
button.step:hover:not(:disabled) { background: var(--bd-raised); border-color: transparent; }
button.step.inspected {
	background: color-mix(in srgb, var(--bd-accent) 7%, transparent);
	box-shadow: inset 2px 0 0 color-mix(in srgb, var(--bd-accent) 55%, transparent);
}
button.step.active {
	background: color-mix(in srgb, var(--bd-accent) 13%, transparent);
	box-shadow: inset 2px 0 0 var(--bd-accent);
}
button.step .step-num {
	position: relative;
	padding-left: 14px;
	min-width: calc(2.4em + 14px);
	font-variant-numeric: tabular-nums;
	flex: none;
}
button.step .step-seat { font-weight: 500; flex: none; max-width: 9em; overflow: hidden; text-overflow: ellipsis; }
button.step .step-move { color: #93c5fd; flex: none; }
button.step .step-args { font-size: 11px; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
button.step .step-now {
	position: absolute;
	left: 0;
	top: 50%;
	transform: translateY(-50%);
}
button.step .step-warn { display: inline-flex; align-items: center; margin-left: auto; align-self: center; color: var(--bd-warn); flex: none; }
.history-actions { margin-top: 8px; flex: none; }
.history-actions button { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px; font-size: 11.5px; line-height: 1; }
.history-actions button.replay-ok {
	color: var(--bd-live);
	border-color: color-mix(in srgb, var(--bd-live) 45%, var(--bd-border));
}
.history-actions button.replay-ok svg { flex: none; }
.diff {
	margin: 0;
	padding: 7px 10px;
	flex: 0 1 auto;
	min-height: 48px;
	overflow: auto;
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 6px;
	word-break: break-all;
}
.diff-row { line-height: 1.45; }
.diff-row + .diff-row {
	margin-top: 3px;
	padding-top: 3px;
	border-top: 1px solid var(--bd-border-subtle);
}
.diff-path { color: #93c5fd; }
.diff-before { color: #fca5a5; }
.diff-arrow { color: var(--bd-muted); margin: 0 2px; }
.diff-after { color: #6ee7b7; }
.pick .error { display: flex; align-items: center; gap: 5px; margin: 0; }
.pick .error svg { flex: none; }
`;

/** Plain controls and helper classes (`row`, `muted`, `check`, ...); also given to slotted content. */
const CONTROLS = /* css */ `
button, select, input, textarea {
	font: inherit;
	color: inherit;
}
button {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 5px;
	background: var(--bd-raised);
	border: 1px solid var(--bd-border);
	border-radius: 5px;
	padding: 4px 10px;
	font-size: 11.5px;
	cursor: pointer;
	line-height: 1.25;
}
button svg { display: block; flex: none; }
button:hover:not(:disabled) { border-color: #3d4557; background: var(--bd-hover); }
button:disabled { opacity: 0.45; cursor: default; }
button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible {
	outline: 1px solid var(--bd-accent);
	outline-offset: 1px;
}
button.ghost { background: transparent; border-color: transparent; }
button.ghost:hover:not(:disabled) { background: var(--bd-raised); border-color: var(--bd-border); }
button.primary {
	background: color-mix(in srgb, var(--bd-accent) 14%, var(--bd-raised));
	border-color: color-mix(in srgb, var(--bd-accent) 55%, transparent);
}
button.primary:hover:not(:disabled) {
	background: color-mix(in srgb, var(--bd-accent) 22%, var(--bd-raised));
	border-color: color-mix(in srgb, var(--bd-accent) 75%, transparent);
}
input[type='checkbox'], input[type='radio'] { accent-color: var(--bd-accent); margin: 0; }
input[type='checkbox'][role='switch'] {
	appearance: none;
	width: 28px;
	height: 16px;
	border-radius: 999px;
	background: var(--bd-bg);
	border: 1px solid var(--bd-border);
	position: relative;
	cursor: pointer;
	flex: none;
	transition: background 120ms, border-color 120ms;
}
input[type='checkbox'][role='switch']::after {
	content: '';
	position: absolute;
	top: 2px;
	left: 2px;
	width: 10px;
	height: 10px;
	border-radius: 50%;
	background: var(--bd-muted);
	transition: transform 120ms, background 120ms;
}
input[type='checkbox'][role='switch']:checked {
	background: color-mix(in srgb, var(--bd-accent) 28%, var(--bd-raised));
	border-color: var(--bd-accent);
}
input[type='checkbox'][role='switch']:checked::after {
	transform: translateX(12px);
	background: var(--bd-text);
}
input[type='checkbox'][role='switch']:disabled { opacity: 0.45; cursor: default; }
.row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.row + .row { margin-top: 10px; }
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
	padding: 4px 8px;
	font-size: 12px;
	line-height: 1.3;
	min-width: 0;
}
input[type='text'], input[type='number'], input[type='search'] {
	height: 26px;
	padding: 0 8px;
	line-height: 24px;
}
input[type='number'] { appearance: textfield; }
input[type='number']::-webkit-inner-spin-button,
input[type='number']::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
select {
	appearance: none;
	height: 26px;
	padding: 0 26px 0 9px;
	line-height: 24px;
	background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none' stroke='%238b94a7' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='3,4.5 6,7.5 9,4.5'/%3E%3C/svg%3E");
	background-repeat: no-repeat;
	background-position: right 8px center;
	background-size: 12px 12px;
	cursor: pointer;
}
select[multiple] {
	min-height: 64px;
	height: auto;
	padding: 4px 8px;
	line-height: 1.4;
	background-image: none;
}
textarea { width: 100%; resize: vertical; }
.row.end { justify-content: flex-end; }
.grid { display: grid; grid-template-columns: auto 1fr; gap: 8px 12px; align-items: center; margin: 8px 0; }
.field { display: grid; gap: 5px; min-width: 0; }
.field .label { color: var(--bd-muted); }
.check, .switch { display: inline-flex; align-items: center; gap: 8px; margin-right: 12px; }
.switch { display: flex; padding: 4px 0; }
.notice { margin-top: 8px; color: var(--bd-live); }
button.active, button[aria-pressed='true'] { border-color: var(--bd-accent); }
input[type='range'] { accent-color: var(--bd-accent); }
fieldset { display: grid; gap: 10px; min-width: 0; margin: 12px 0 0; padding: 0; border: 0; }
fieldset > button { justify-self: start; }
legend {
	margin: 0 0 8px;
	padding: 0;
	font-size: 12px;
	font-weight: 500;
	color: var(--bd-text);
}
h3 {
	display: flex;
	gap: 5px 8px;
	align-items: center;
	flex-wrap: wrap;
	margin: 0 0 10px;
	padding: 0;
	font-size: 11px;
	font-weight: 500;
	letter-spacing: 0.04em;
	text-transform: uppercase;
	color: var(--bd-muted);
}
h3 .hint { text-transform: none; letter-spacing: 0; font-size: 11px; margin-left: auto; }
p { margin: 0; }
.group { margin-top: 20px; }
.group:first-child { margin-top: 0; }
.group.subgroup { margin-top: 12px; }
.group.subgroup > summary h3,
.group.subgroup > h3 {
	font-size: 12px;
	font-weight: 500;
	letter-spacing: 0;
	text-transform: none;
	color: var(--bd-text);
}
.chevron {
	flex: none;
	color: var(--bd-muted);
	transition: transform 140ms ease;
}
details.group > summary { cursor: pointer; list-style: none; }
details.group > summary::-webkit-details-marker { display: none; }
details.group > summary:hover h3,
details.group > summary:hover h3 .chevron { color: var(--bd-text); }
details.group[open] > summary h3 .chevron { transform: rotate(90deg); }
details.group:not([open]) > summary h3 { margin-bottom: 0; }
.button-list { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
button.confirm { border-color: var(--bd-danger); color: var(--bd-danger); }
.edit-card { display: flex; flex-direction: column; gap: 6px; }
.action-item {
	padding: 8px 10px;
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 6px;
}
.settings-card {
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 6px;
	overflow: hidden;
}
.card-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	min-height: 37px;
	padding: 5px 10px;
	background: color-mix(in srgb, var(--bd-raised) 55%, var(--bd-surface));
	border-bottom: 1px solid var(--bd-border-subtle);
	font-size: 12px;
	font-weight: 500;
	color: var(--bd-text);
}
.card-head > button { height: 26px; padding: 0 10px; line-height: 1; flex: none; }
.card-body { padding: 4px 0; }
.card-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	min-height: 36px;
	padding: 5px 10px;
	min-width: 0;
}
.card-row > label.switch {
	width: 100%;
	min-height: 26px;
	justify-content: space-between;
	gap: 12px;
	padding: 0;
	margin: 0;
	cursor: pointer;
}
.card-label {
	font-size: 12px;
	line-height: 1.35;
	color: var(--bd-text);
	min-width: 0;
}
.card-control {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	flex: 0 1 auto;
	min-width: 0;
}
.card-control > select { max-width: 168px; }
.card-control > button { height: 26px; padding: 0 10px; line-height: 1; flex: none; }
.card-control > .unit { font-size: 11.5px; color: var(--bd-muted); }
.card-sub {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 8px 10px;
}
.card-body + .card-sub { border-top: 1px solid var(--bd-border-subtle); }
.card-footer {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 8px;
	min-height: 37px;
	padding: 5px 10px;
	background: color-mix(in srgb, var(--bd-raised) 55%, var(--bd-surface));
	border-top: 1px solid var(--bd-border-subtle);
}
.card-footer.split { justify-content: space-between; }
.card-footer button.primary,
.card-footer > button { height: 26px; padding: 0 10px; line-height: 1; }
input.num-list { width: 82px; text-align: center; font-variant-numeric: tabular-nums; }
.action-row { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; margin: 0; }
.action-row .action-label { flex: 0 1 11em; min-width: 6em; font-size: 12px; font-weight: 400; overflow-wrap: anywhere; }
.action-row .controls { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; flex: 1 1 8em; min-width: 0; }
.action-row .controls > input[type='number'] { width: 68px; text-align: center; font-variant-numeric: tabular-nums; }
.action-row .controls > .unit { font-size: 12px; color: var(--bd-muted); }
.action-row > button { height: 26px; padding: 0 10px; line-height: 1; margin-left: auto; }
.reason { display: flex; align-items: center; gap: 5px; margin: 6px 0 0; font-size: 11px; }
.reason svg { flex: none; }
.stepper {
	display: inline-flex;
	align-items: center;
	height: 26px;
	background: var(--bd-surface);
	border: 1px solid var(--bd-border);
	border-radius: 5px;
	overflow: hidden;
}
.stepper input {
	width: 32px;
	height: 100%;
	border: 0;
	border-radius: 0;
	background: transparent;
	padding: 0 2px;
	text-align: center;
	font-size: 12px;
	font-variant-numeric: tabular-nums;
	appearance: textfield;
}
.stepper input::placeholder { color: var(--bd-muted); opacity: 0.7; }
.stepper button {
	width: 24px;
	height: 100%;
	border: 0;
	border-radius: 0;
	padding: 0;
	background: transparent;
	color: var(--bd-muted);
	display: inline-grid;
	place-items: center;
	line-height: 1;
}
.stepper button:hover:not(:disabled) { color: var(--bd-text); background: var(--bd-raised); border-color: transparent; }
select.narrow { width: auto; }
.counts-wrap { display: flex; flex-direction: column; width: 100%; }
.counts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 16px; width: 100%; }
.counts.card-counts { padding: 8px 10px; }
.card-sub .counts.card-counts { padding: 0; }
.count { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
.count > .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--bd-muted); }
.count > input[type='number'] { width: 56px; text-align: center; font-variant-numeric: tabular-nums; }
.counts-fill { display: flex; align-items: center; gap: 8px; min-width: 0; }
button.fill-btn {
	height: 26px;
	width: 26px;
	padding: 0;
	display: inline-grid;
	place-items: center;
	color: var(--bd-muted);
}
button.fill-btn:hover:not(:disabled) { color: var(--bd-text); }
`;

export const STYLES = CONTROLS + HOST;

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
body:has(bame-devtools) {
	box-sizing: border-box;
	padding-left: var(--bd-dock-left, 0px);
	padding-right: var(--bd-dock-right, 0px);
}
bame-devtools > [slot] { font: 12.5px/1.4 var(--bd-font); color: var(--bd-text); }
${scope(CONTROLS, 'bame-devtools > [slot]')}`;
