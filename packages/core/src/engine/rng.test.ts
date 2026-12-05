import { describe, expect, it } from 'vitest';
import { SeededRNG } from './rng';

const draws = (rng: SeededRNG, n = 10) =>
	Array.from({ length: n }, () => rng.next());
const sample = <T>(n: number, draw: () => T) => Array.from({ length: n }, draw);

describe('SeededRNG', () => {
	it('is deterministic per seed and differs across seeds', () => {
		expect(draws(new SeededRNG(12345))).toEqual(draws(new SeededRNG(12345)));
		expect(draws(new SeededRNG(1))).not.toEqual(draws(new SeededRNG(2)));
		// Seeds are uint32: a negative seed is its unsigned equivalent.
		expect(draws(new SeededRNG(-1))).toEqual(draws(new SeededRNG(0xffffffff)));
	});

	it('hashes string seeds deterministically (including empty and unicode)', () => {
		for (const seed of ['test-seed', '', '🎲 émoji ✓'])
			expect(draws(SeededRNG.fromString(seed))).toEqual(
				draws(SeededRNG.fromString(seed)),
			);
		expect(draws(SeededRNG.fromString('a'))).not.toEqual(
			draws(SeededRNG.fromString('b')),
		);
	});

	it('next() stays in [0, 1)', () => {
		const rng = new SeededRNG(0);
		for (const value of draws(rng, 10_000)) {
			expect(value).toBeGreaterThanOrEqual(0);
			expect(value).toBeLessThan(1);
		}
	});

	it('nextInt() covers [min, max] inclusively, roughly uniformly', () => {
		const rng = new SeededRNG(7);
		expect(new Set(sample(100, () => rng.nextInt(5, 5)))).toEqual(new Set([5]));
		const values = sample(6000, () => rng.nextInt(-2, 3));
		expect(new Set(values)).toEqual(new Set([-2, -1, 0, 1, 2, 3]));
		for (let face = -2; face <= 3; face++) {
			const count = values.filter((v) => v === face).length;
			expect(count).toBeGreaterThan(800);
			expect(count).toBeLessThan(1200);
		}
	});

	it('nextFloat() stays in [min, max)', () => {
		const rng = new SeededRNG(9);
		for (const value of sample(1000, () => rng.nextFloat(-5, -1))) {
			expect(value).toBeGreaterThanOrEqual(-5);
			expect(value).toBeLessThan(-1);
		}
		expect(rng.nextFloat(2, 2)).toBe(2);
	});

	it('choice() picks every element over time and rejects an empty array', () => {
		const rng = new SeededRNG(11);
		expect(rng.choice(['only'])).toBe('only');
		expect(new Set(sample(200, () => rng.choice(['a', 'b', 'c'])))).toEqual(
			new Set(['a', 'b', 'c']),
		);
		expect(() => rng.choice([])).toThrow('Cannot select from empty array');
	});

	it('shuffle() permutes in place, deterministically per seed', () => {
		const items = Array.from({ length: 20 }, (_, i) => i);
		const shuffled = [...items];
		expect(new SeededRNG(3).shuffle(shuffled)).toBe(shuffled);
		expect([...shuffled].sort((a, b) => a - b)).toEqual(items);
		expect(shuffled).not.toEqual(items);
		expect(new SeededRNG(3).shuffle([...items])).toEqual(shuffled);
		expect(new SeededRNG(4).shuffle([...items])).not.toEqual(shuffled);
		expect(new SeededRNG(3).shuffle([])).toEqual([]);
		expect(new SeededRNG(3).shuffle([1])).toEqual([1]);
	});

	it('boolean() honours its probability (default 0.5)', () => {
		const rng = new SeededRNG(13);
		expect(sample(100, () => rng.boolean(1)).every(Boolean)).toBe(true);
		expect(sample(100, () => rng.boolean(0)).some(Boolean)).toBe(false);
		const share = (p?: number) =>
			sample(10_000, () => rng.boolean(p)).filter(Boolean).length / 10_000;
		expect(share()).toBeCloseTo(0.5, 1);
		expect(share(0.2)).toBeCloseTo(0.2, 1);
	});

	it('resumes the same stream from a saved state (uint32)', () => {
		const rng = new SeededRNG(12345);
		draws(rng, 3);
		const state = rng.getState();
		const ahead = draws(rng, 5);
		const other = new SeededRNG(54321);
		other.setState(state);
		expect(draws(other, 5)).toEqual(ahead);
		other.setState(-1);
		expect(other.getState()).toBe(0xffffffff);
	});

	it('keeps a uint32 cursor and matches a reference Mulberry32 stream', () => {
		const rng = new SeededRNG(0xffffffff);
		let a = 0xffffffff | 0;
		const reference = () => {
			a = (a + 0x6d2b79f5) | 0;
			let t = Math.imul(a ^ (a >>> 15), 1 | a);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
		for (let i = 0; i < 10_000; i++) expect(rng.next()).toBe(reference());
		expect(rng.getState()).toBeLessThan(2 ** 32);
		expect(rng.getState()).toBeGreaterThanOrEqual(0);
	});
});
