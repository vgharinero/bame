import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createTimeline } from '../replay/index';
import { exportSnapshot, importSnapshot } from '../replay/snapshot';
import {
	applyMove,
	createGameRandom,
	createMatch,
	defaultRandomProvider,
	defineGame,
	type Match,
	type RandomProvider,
	replayMatch,
	restoreMatch,
	SecureRNG,
	undoMove,
} from './index';
import { sha256 } from './sha256';

const hex = (words: Uint32Array) =>
	Array.from(words, (w) => w.toString(16).padStart(8, '0')).join('');
const draws = (rng: SecureRNG, n: number) =>
	Array.from({ length: n }, () => rng.next());

const dice = (randomProvider?: RandomProvider) =>
	defineGame({
		name: 'dice',
		players: 1,
		...(randomProvider ? { randomProvider } : {}),
		setup: ({ random }) => ({ rolls: random.dice(2) }),
		moves: {
			roll: ({ state, random }) => {
				state.rolls.push(...random.dice(2));
			},
		},
		turn: { allowUndo: true },
	});
type Dice = Match<{ rolls: number[] }, unknown>;
const roll = (match: Dice, game = dice()): Dice => {
	const outcome = applyMove(game, match, 'a', 'roll', []);
	if (!outcome.ok) throw new Error(outcome.error);
	return outcome.match;
};

describe('sha256', () => {
	it('matches node:crypto around every padding boundary', () => {
		for (const length of [0, 1, 3, 40, 55, 56, 63, 64, 65, 119, 120, 1000]) {
			const bytes = Uint8Array.from({ length }, (_, i) => (i * 37) & 255);
			expect(hex(sha256(bytes))).toBe(
				createHash('sha256').update(bytes).digest('hex'),
			);
		}
	});
});

describe('SecureRNG', () => {
	it('is SHA-256(SHA-256(seed) || block index) read as uint32 words', () => {
		const key = createHash('sha256').update('sééd 🎲').digest();
		const expected = [0, 1, 2].flatMap((index) => {
			const counter = Buffer.alloc(8);
			counter.writeBigUInt64BE(BigInt(index));
			const block = createHash('sha256').update(key).update(counter).digest();
			return Array.from({ length: 8 }, (_, i) => block.readUInt32BE(i * 4));
		});
		expect(draws(new SecureRNG('sééd 🎲'), 24)).toEqual(
			expected.map((word) => word / 2 ** 32),
		);
	});

	it('resumes from any position, including past 2^32 blocks', () => {
		const all = draws(new SecureRNG('s'), 20);
		for (const at of [0, 1, 7, 8, 9, 16]) {
			const rng = new SecureRNG('s', at);
			expect(draws(rng, 4)).toEqual(all.slice(at, at + 4));
			expect(rng.getState()).toBe(at + 4);
		}
		expect(draws(new SecureRNG('s', 2 ** 35), 8)).not.toEqual(all.slice(0, 8));
		expect(() => new SecureRNG('s', -1)).toThrow(RangeError);
	});

	it('uses the whole seed, not a 32-bit hash of it', () => {
		// These seeds collide in the old generator's string hash.
		expect(createGameRandom('Aa').next()).toBe(createGameRandom('BB').next());
		expect(new SecureRNG('Aa').next()).not.toBe(new SecureRNG('BB').next());
	});

	it('rolls fair dice', () => {
		const counts = new Array(6).fill(0);
		for (const face of defaultRandomProvider.create('fair').dice(60_000))
			counts[face - 1]++;
		for (const count of counts) {
			expect(count).toBeGreaterThan(9_500);
			expect(count).toBeLessThan(10_500);
		}
	});
});

describe('matches created with the former default provider', () => {
	const former: RandomProvider = {
		id: 'mulberry32-v1',
		create: (seed, cursor) => createGameRandom(cursor ?? seed),
	};
	const start = () =>
		createMatch(dice(former), { players: ['a'], seed: 'old' });

	it('keep their stream through moves, undo, replay and timelines', () => {
		const expected = createGameRandom('old').dice(6);
		const match = roll(roll(start()));
		expect(match.state.rolls).toEqual(expected);
		expect(match.randomProviderId).toBe('mulberry32-v1');
		expect(replayMatch(dice(), match).state).toEqual(match.state);
		expect(createTimeline(dice(), match).at(1).state.rolls).toEqual(
			expected.slice(0, 4),
		);
		const undone = undoMove(dice(), match, 'a');
		if (!undone.ok) throw new Error(undone.error);
		expect(roll(undone.match).state).toEqual(match.state);
	});

	it('keep it when imported or restored', () => {
		const match = roll(start());
		const imported = importSnapshot(dice(), exportSnapshot(dice(), match));
		expect(imported.via).toBe('replay');
		const restored = restoreMatch(dice(), match);
		const expected = createGameRandom('old').dice(6);
		for (const copy of [imported.match, restored])
			expect(roll(copy).state.rolls).toEqual(expected);
	});

	it('are never created anew, and custom providers still reject them', () => {
		expect(createMatch(dice(), { players: ['a'] }).randomProviderId).toBe(
			'sha256-ctr-v1',
		);
		const custom = dice({ ...defaultRandomProvider, id: 'custom' });
		expect(applyMove(custom, start(), 'a', 'roll', [])).toMatchObject({
			ok: false,
			code: 'INCOMPATIBLE_RULES',
		});
	});
});
