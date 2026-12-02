import { BameError } from '../engine/errors.js';

/**
 * Wrap any candidate 1-based slot number into the `[1, count]` range.
 */
export function normalizeSlot(preferred: number, count: number): number {
	if (!Number.isInteger(count) || count < 1) {
		throw new BameError({
			code: 'INVALID_SLOT_COUNT',
			message: 'Slot pool must contain at least one slot',
			params: { count },
		});
	}
	return Number.isInteger(preferred)
		? ((((preferred - 1) % count) + count) % count) + 1
		: 1;
}

/**
 * Pick the first available 1-based slot starting at `preferred`, wrapping
 * around the `[1, count]` pool until a free slot is found.
 */
export function pickAvailableSlot(
	preferred: number,
	count: number,
	used: ReadonlySet<number>,
): number {
	const start = normalizeSlot(preferred, count);
	for (let offset = 0; offset < count; offset += 1) {
		const slot = ((start - 1 + offset) % count) + 1;
		if (!used.has(slot)) return slot;
	}
	throw new BameError({
		code: 'SLOTS_UNAVAILABLE',
		message: 'No available slots left in pool',
		params: { count, usedCount: used.size },
	});
}

/**
 * Deterministically assign collision-free 1-based slots (e.g. seat colors,
 * avatars, tokens). Input order determines priority: every item's uncontested
 * first choice is reserved before earlier collisions fall back to next slots.
 */
export function assignUniqueSlots<T extends { id: string }>(
	items: ReadonlyArray<T>,
	getPreferred: (item: T) => number,
	count: number,
): Record<string, number> {
	const firstChoices = new Map<number, string>();
	const normalized = items.map((item) => ({
		item,
		slot: normalizeSlot(getPreferred(item), count),
	}));
	for (const entry of normalized) {
		if (!firstChoices.has(entry.slot)) {
			firstChoices.set(entry.slot, entry.item.id);
		}
	}
	const used = new Set(firstChoices.keys());
	const result: Record<string, number> = Object.create(null);
	for (const entry of normalized) {
		const assigned =
			firstChoices.get(entry.slot) === entry.item.id
				? entry.slot
				: pickAvailableSlot(entry.slot, count, used);
		result[entry.item.id] = assigned;
		used.add(assigned);
	}
	return result;
}
