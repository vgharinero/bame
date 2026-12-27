import { sha256 } from './sha256.js';

/** Draw helpers shared by every generator, all derived from `next()`. */
abstract class RandomSource {
	/** Random float in [0, 1) */
	abstract next(): number;

	nextInt(min: number, max: number): number {
		return Math.floor(this.next() * (max - min + 1)) + min;
	}

	nextFloat(min: number, max: number): number {
		return this.next() * (max - min) + min;
	}

	choice<T>(array: T[]): T {
		if (array.length === 0) {
			throw new Error('Cannot select from empty array');
		}
		return array[this.nextInt(0, array.length - 1)];
	}

	shuffle<T>(array: T[]): T[] {
		for (let i = array.length - 1; i > 0; i--) {
			const j = this.nextInt(0, i);
			[array[i], array[j]] = [array[j], array[i]];
		}
		return array;
	}

	boolean(probability: number = 0.5): boolean {
		return this.next() < probability;
	}
}

/**
 * Fast Mulberry32 generator. Its 32-bit state can be brute-forced from a
 * handful of outputs, so never use it for anything players must not predict.
 */
export class SeededRNG extends RandomSource {
	private state: number;

	constructor(seed: number) {
		super();
		// Ensure seed is a 32-bit integer
		this.state = seed >>> 0;
	}

	static fromString(seed: string) {
		let hash = 0;
		for (let i = 0; i < seed.length; i++) {
			hash = (hash << 5) - hash + seed.charCodeAt(i);
			hash = hash >>> 0;
		}
		return new SeededRNG(hash);
	}

	next(): number {
		// Keep the counter a uint32: an unbounded float sum loses low bits after
		// ~5M draws. Outputs are unchanged since every use below is mod 2^32.
		this.state = (this.state + 0x6d2b79f5) >>> 0;
		let t = this.state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	}

	getState(): number {
		return this.state;
	}

	setState(state: number): void {
		this.state = state >>> 0;
	}
}

const WORDS_PER_BLOCK = 8;

/**
 * Unpredictable generator for matches: SHA-256 in counter mode, keyed by the
 * hash of the whole seed string. Outputs reveal neither the seed nor other
 * outputs, so it is as hard to predict as the seed is to guess (match seeds
 * default to a random UUID). The state is only a position in the stream.
 */
export class SecureRNG extends RandomSource {
	private key?: Uint32Array;
	private block?: Uint32Array;
	private blockIndex = -1;

	constructor(
		private readonly seed: string,
		private position = 0,
	) {
		super();
		if (!Number.isSafeInteger(position) || position < 0)
			throw new RangeError('RNG position must be a non-negative integer');
	}

	next(): number {
		const index = Math.floor(this.position / WORDS_PER_BLOCK);
		if (!this.block || index !== this.blockIndex) {
			this.block = this.computeBlock(index);
			this.blockIndex = index;
		}
		const word = this.block[this.position % WORDS_PER_BLOCK];
		this.position += 1;
		return word / 4294967296;
	}

	getState(): number {
		return this.position;
	}

	/** SHA-256(key || index as uint64), big-endian. */
	private computeBlock(index: number): Uint32Array {
		// Hashed on first draw, so moves without randomness cost nothing.
		this.key ??= sha256(new TextEncoder().encode(this.seed));
		const input = new DataView(new ArrayBuffer(40));
		this.key.forEach((word, i) => {
			input.setUint32(i * 4, word);
		});
		input.setUint32(32, Math.floor(index / 4294967296));
		input.setUint32(36, index % 4294967296);
		return sha256(new Uint8Array(input.buffer));
	}
}
