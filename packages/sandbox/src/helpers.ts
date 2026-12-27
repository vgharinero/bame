import type { MatchView } from '@bame/core';
import type { SandboxFieldDescriptor } from './fields.js';
import { listSandboxActions, type SandboxSettingDescriptor } from './game.js';

/** A sandbox action waiting for a board click. */
export interface SandboxPick {
	actionId: string;
	/** Board target kind of the picked field (e.g. `'piece'`, `'territory'`). */
	target: string;
	onPick(targetId: string): void;
}

/** Fields the board fills in (non-player targets). */
export const isPickField = (field: SandboxFieldDescriptor): boolean =>
	field.type === 'target' && Boolean(field.target) && field.target !== 'player';

/** Fields a UI player picker fills (`subject: true`). */
export const isSubjectField = (field: SandboxFieldDescriptor): boolean =>
	Boolean(field.subject) &&
	field.type === 'target' &&
	field.target === 'player' &&
	!field.multiple;

/**
 * A field's starting value. Player targets default to `subject` (a player
 * picker), so a form for another seat never starts on the viewer.
 */
export function getFieldInitialValue(
	field: SandboxFieldDescriptor,
	subject: string | null,
): unknown {
	if (Object.hasOwn(field, 'initial')) return structuredClone(field.initial);
	if (Object.hasOwn(field, 'default')) return structuredClone(field.default);
	if (field.optional) return undefined;
	switch (field.type) {
		case 'number':
			return field.min ?? 0;
		case 'boolean':
			return false;
		case 'choice':
			return field.choices?.[0]?.value ?? field.options?.[0] ?? '';
		case 'list':
			return [];
		case 'counts':
			return Object.fromEntries(
				(field.choices ?? []).map((c) => [c.value, field.min ?? 0]),
			);
		case 'target':
			return field.target === 'player'
				? field.multiple
					? subject
						? [subject]
						: []
					: (subject ?? '')
				: (field.choices?.[0]?.value ?? '');
		case 'text':
			return field.choices?.[0]?.value ?? '';
		default:
			return null;
	}
}

/**
 * Board picking: the active tool's single non-player target field receives
 * the clicked target id; non-continuous actions end the pick.
 */
export function resolveSandboxPick(options: {
	game: object;
	view: MatchView<unknown> | null;
	activeTool: string | null;
	edit(id: string, payload: unknown): unknown;
	endPick(): void;
	audience?: string | string[] | 'all';
}): SandboxPick | null {
	const { game, view, activeTool, audience } = options;
	if (!activeTool || !view) return null;
	let action: ReturnType<typeof listSandboxActions>[number] | undefined;
	try {
		action = listSandboxActions(
			game,
			view,
			audience !== undefined ? { audience } : undefined,
		).find((a) => a.id === activeTool);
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

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Keep only strictly positive numeric entries, sorted by key. */
export function positiveCounts(value: unknown): Record<string, number> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>)
			.filter(([, amount]) => typeof amount === 'number' && amount > 0)
			.sort(([a], [b]) => a.localeCompare(b)) as [string, number][],
	);
}

/** Normalize a live setting value for dirty-checking. */
export function canonicalSettingValue(
	setting: SandboxSettingDescriptor,
	value: unknown,
): unknown {
	if (setting.type === 'counts') return positiveCounts(value);
	if (value === undefined) return null;
	return value;
}

/** Validate a draft value against a live setting descriptor. */
export function isSettingValid(
	setting: SandboxSettingDescriptor,
	value: unknown,
): boolean {
	if (value === undefined || value === null) return setting.optional;
	if (setting.type === 'number') {
		if (typeof value !== 'number' || !Number.isFinite(value)) return false;
		const integer =
			setting.integer ??
			(setting.step !== undefined && setting.unit !== 'percent');
		if (integer && !Number.isSafeInteger(value)) return false;
		if (setting.min !== undefined && value < setting.min) return false;
		if (setting.max !== undefined && value > setting.max) return false;
		return true;
	}
	if (setting.type === 'counts') {
		if (!value || typeof value !== 'object' || Array.isArray(value))
			return false;
		const min = setting.min ?? 0;
		return Object.values(value).every(
			(amount) =>
				typeof amount === 'number' &&
				Number.isSafeInteger(amount) &&
				amount >= min &&
				(setting.max === undefined || amount <= setting.max),
		);
	}
	if (setting.type === 'list') {
		if (!Array.isArray(value)) return false;
		if (setting.meta?.itemType === 'number')
			return value.every(
				(item) => typeof item === 'number' && Number.isFinite(item),
			);
		return true;
	}
	return true;
}

function writePatch(
	target: Record<string, unknown>,
	path: readonly string[],
	value: unknown,
) {
	let cursor = target;
	for (let i = 0; i < path.length - 1; i++) {
		const segment = path[i];
		if (UNSAFE_KEYS.has(segment)) return;
		const next = cursor[segment];
		if (!next || typeof next !== 'object' || Array.isArray(next))
			cursor[segment] = {};
		cursor = cursor[segment] as Record<string, unknown>;
	}
	const leaf = path[path.length - 1];
	if (leaf && !UNSAFE_KEYS.has(leaf)) cursor[leaf] = value;
}

/** Build a nested `sandbox:configure` patch safely, ignoring prototype-polluting keys. */
export function buildSettingsPatch(
	items: readonly SandboxSettingDescriptor[],
	getValue: (item: SandboxSettingDescriptor) => unknown,
): Record<string, unknown> {
	const patch: Record<string, unknown> = {};
	for (const item of items) {
		const raw = getValue(item);
		const value = item.type === 'counts' ? positiveCounts(raw) : raw;
		writePatch(patch, item.path ?? [item.key], value);
	}
	return patch;
}
