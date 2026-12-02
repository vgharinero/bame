import { describe, expect, it } from 'vitest';
import { BameError } from '../engine/errors.js';
import {
	assignUniqueSlots,
	normalizeSlot,
	pickAvailableSlot,
} from './slots.js';

describe('unique slot assignment helpers', () => {
	it('normalizes arbitrary preferred numbers into 1..count', () => {
		expect(normalizeSlot(1, 5)).toBe(1);
		expect(normalizeSlot(6, 5)).toBe(1);
		expect(normalizeSlot(0, 5)).toBe(5);
		expect(normalizeSlot(-1, 5)).toBe(4);
		expect(normalizeSlot(Number.NaN, 5)).toBe(1);
		expect(() => normalizeSlot(1, 0)).toThrow(BameError);
	});

	it('picks the next unused slot and rejects when exhausted', () => {
		expect(pickAvailableSlot(2, 4, new Set([2, 3]))).toBe(4);
		expect(pickAvailableSlot(4, 4, new Set([4, 1]))).toBe(2);
		expect(() => pickAvailableSlot(1, 3, new Set([1, 2, 3]))).toThrow(
			BameError,
		);
	});

	it('reserves uncontested first choices before resolving earlier collisions', () => {
		const assignments = assignUniqueSlots(
			[
				{ id: 'alice', color: 1 },
				{ id: 'bob', color: 1 },
				{ id: 'carol', color: 2 },
			],
			(player) => player.color,
			4,
		);
		expect(assignments).toEqual({
			alice: 1,
			bob: 3,
			carol: 2,
		});
	});
});
