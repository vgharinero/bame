import type { MatchView } from '@bame/core';
import { listSandboxActions } from '@bame/sandbox';
import { isPickField } from './forms.js';

/** A devtools action waiting for a board click. */
export interface DevPick {
	actionId: string;
	/** Board target kind of the picked field (e.g. `'piece'`, `'territory'`). */
	target: string;
	onPick(targetId: string): void;
}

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
	const { game, view, activeTool } = options;
	if (!activeTool || !view) return null;
	let action: ReturnType<typeof listSandboxActions>[number] | undefined;
	try {
		action = listSandboxActions(game, view).find((a) => a.id === activeTool);
	} catch {
		return null;
	}
	const field = action?.fields?.find(isPickField);
	if (!action || !field?.target) return null;
	const { id, continuous } = action;
	return {
		actionId: id,
		target: field.target,
		onPick(targetId) {
			void options.edit(id, { [field.key]: targetId });
			if (!continuous) options.endPick();
		},
	};
}
