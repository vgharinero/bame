import type { Match, MatchView } from '@bame/core';
import type { MessageReference } from '@bame/core/patterns';
import type { Timeline } from '@bame/core/replay';
import type { SandboxActionDescriptor, SandboxSlice } from '@bame/sandbox';
import type { DevtoolsSnapshot, DevtoolsStore } from '../store.js';
import type { DevtoolsHost } from './host.js';

export interface EditError {
	/** Action id or operation (`'fork'`, `'import'`, ...). */
	action: string;
	code: string;
	params?: Record<string, unknown>;
}

/** Element-local UI state (not persisted, not in the store). */
export interface UiState {
	filter: string;
	expanded: string | null;
	drafts: Record<string, Record<string, unknown>>;
	inspectorOpen: boolean;
	tall: boolean;
	/** Timeline step whose diff is shown. */
	selected: number | null;
	notice: string | null;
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
	/** Run a sandbox edit; failures render inline. `then` runs on success. */
	edit(actionId: string, payload?: unknown, then?: () => void): void;
	/** Run any async devtools operation with the same pending/error handling. */
	run(action: string, task: () => Promise<unknown>): void;
	t(label: string | MessageReference): string;
	seatName(id: string): string;
	invalidate(): void;
}
