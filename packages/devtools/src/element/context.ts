import type { Match, MatchView } from '@bame/core';
import type { Text } from '@bame/core/patterns';
import type { Timeline } from '@bame/core/replay';
import type { SandboxActionDescriptor, SandboxSlice } from '@bame/sandbox';
import type { DevtoolsSnapshot, DevtoolsStore } from '../store.js';
import type { DevtoolsHost } from './host.js';
import type { DevtoolsMessageKey } from './messages.js';

export interface EditError {
	/** Action id or operation (`'fork'`, `'import'`, ...). */
	action: string;
	code: string;
	params?: Record<string, unknown>;
}

/** Element-local UI state (not persisted, not in the store). */
export interface UiState {
	/** Form values per draft key (action id, option key, ...). */
	drafts: Record<string, Record<string, unknown>>;
	/** Fields the user changed per draft key; untouched fields follow the match. */
	touched: Record<string, Set<string>>;
	/** Player the Edit tab targets (`null`: the current player). */
	subject: string | null;
	/** Open state of collapsible sections, by section key. */
	sections: Record<string, boolean>;
	/** Inspect tab: expanded paths, search text, changed filter, transient copy & focus state. */
	inspect: {
		open: Set<string>;
		query: string;
		changedOnly: boolean;
		copied: string | null;
		focusPath: string | null;
		focusedPath: string | null;
	};
	tall: boolean;
	/** Timeline step whose diff is shown. */
	selected: number | null;
	/** Collapse scrubbing into the floating mini bar instead of keeping the panel open. */
	scrubMini: boolean;
	/** Last replay consistency check result for the loaded timeline key. */
	replayCheck: { key: string; ok: boolean; detail: string } | null;
	/** Auto-switch viewed seat when another controlled seat receives the turn. */
	followTurn: boolean;
	/** The panel's feedback line (results); errors come from `error`. */
	notice: string | null;
	noticeOk: boolean;
	/** Key of the destructive button waiting for its second click (`confirmButton`). */
	confirm: string | null;
	/** Active collapsed preview metadata (`panelMode === 'previewing'`). */
	preview: {
		toolId: string;
		label: string;
		groupId?: string;
		sawActive: boolean;
	} | null;
}

export interface LoadedTimeline {
	key: string;
	match: Match;
	timeline: Timeline;
}

/** Everything a tab renderer needs; rebuilt on every render. */
export interface TabContext {
	host: DevtoolsHost;
	store: DevtoolsStore;
	snapshot: DevtoolsSnapshot;
	view: MatchView<unknown> | null;
	/** The view's sandbox slice when the host has the sandbox capability. */
	sandbox: SandboxSlice | null;
	actions: readonly SandboxActionDescriptor[];
	ui: UiState;
	pending: boolean;
	error: EditError | null;
	timeline: LoadedTimeline | null;
	/** `true`, or the rejection code. */
	availability(actionId: string): true | string;
	/**
	 * Run a sandbox edit; the result shows in the feedback line. `then` runs on
	 * success and may return the feedback text (default: the action's label).
	 */
	edit(
		actionId: string,
		payload?: unknown,
		// biome-ignore lint/suspicious/noConfusingVoidType: optional feedback
		then?: () => string | void,
	): void;
	/** Run any async devtools operation with the same pending/error handling. */
	run(action: string, task: () => Promise<unknown>): void;
	/**
	 * Player-facing text (sandbox labels, scenarios, error codes): the host's
	 * `translate`, then the bundled catalogs; `undefined` when both miss.
	 */
	lookup(text: Text): string | undefined;
	/** `lookup`, falling back to the key. */
	text(text: Text): string;
	/** The panel's own text (`devtools` catalog, host locale, English fallback). */
	msg(
		key: DevtoolsMessageKey,
		params?: Record<string, string | number>,
	): string;
	seatName(id: string): string;
	/** The view the game shows: the scrubbed step while scrubbing, else live. */
	shown: MatchView<unknown> | null;
	/** Whether a collapsible section is open (`fallback` until toggled). */
	isOpen(key: string, fallback: boolean): boolean;
	setOpen(key: string, open: boolean): void;
	invalidate(): void;
}
