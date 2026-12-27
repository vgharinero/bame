import type { MatchView } from '@bame/core';
import { resolveSandboxPick, type SandboxPick } from '@bame/sandbox';

/** A devtools action waiting for a board click. */
export type DevPick = SandboxPick;

/**
 * Board picking: the active tool's single non-player target field receives
 * the clicked target id; non-continuous actions end the pick.
 */
export function resolvePick(options: {
	game: object;
	view: MatchView<unknown> | null;
	activeTool: string | null;
	edit(id: string, payload: unknown): unknown;
	endPick(): void;
}): DevPick | null {
	return resolveSandboxPick(options);
}
