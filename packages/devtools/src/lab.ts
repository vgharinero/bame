import type { Text } from '@bame/core/patterns';
import type { SandboxChoice } from '@bame/sandbox';

/**
 * How an interactive devtools trigger behaves when activated:
 * - `'stay-open'`: keeps the panel open (for state/modifier tinkering).
 * - `'collapse-preview'`: collapses the panel to a compact bar while the preview
 *   or board effect plays out.
 */
export type LabBehavior = 'stay-open' | 'collapse-preview';

export interface LabTrigger {
	id: string;
	label: Text;
	description?: Text;
	/** Optional second-level heading grouping related triggers cleanly. */
	subgroup?: Text;
	variant?: 'primary' | 'secondary';
	active?: boolean;
	disabled?: boolean;
	behavior?: LabBehavior;
	/** Label shown in the compact bar while collapsed (defaults to `label`). */
	previewLabel?: Text;
}

export interface LabField {
	key: string;
	label: Text;
	type: 'boolean' | 'choice' | 'number' | 'range' | 'target';
	target?: 'player';
	multiple?: boolean;
	optional?: boolean;
	integer?: boolean;
	min?: number;
	max?: number;
	step?: number;
	unit?: 'percent' | 'multiplier' | 'points';
	choices?: readonly SandboxChoice[];
	value: unknown;
	disabled?: boolean;
}

export interface LabResetAction {
	label: Text;
	disabled?: boolean;
}

export interface LabGroup {
	id: string;
	label: Text;
	hint?: Text;
	defaultOpen?: boolean;
	/** Triggers rendered as buttons (grouped by `subgroup` when set). */
	triggers?: readonly LabTrigger[];
	/** Settings rendered uniformly in a bottom `Settings` card. */
	settings?: readonly LabField[];
	/** Action shown in the `Settings` card header (e.g. Back to live / Close / Stop). */
	reset?: LabResetAction;
	/** Keeps bots paused and keeps a collapsed preview bar open while active. */
	busy?: boolean;
}

export interface LabDefinition {
	groups: readonly LabGroup[];
	onTrigger(groupId: string, triggerId: string): void;
	onSettingChange(groupId: string, key: string, value: unknown): void;
	onReset?(groupId: string): void;
}
