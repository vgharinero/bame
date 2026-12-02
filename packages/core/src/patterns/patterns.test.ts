import { describe, expect, it } from 'vitest';
import { createGameRandom } from '../engine/random.js';
import {
	addResources,
	appendBoundedLog,
	canAfford,
	createDeck,
	diffBoundedLog,
	discardCards,
	drawCards,
	spendResources,
	totalResources,
	transferResources,
} from './index.js';

type ResourceKey = 'cash' | 'gold' | 'silver';

describe('@bame/core/patterns', () => {
	it('creates deterministic decks and supports reshuffle, recycle, and stop exhaustion policies', () => {
		const rng = createGameRandom('deck-seed');
		let deck = createDeck(['a', 'b', 'c'], rng);
		expect(deck.draw).toHaveLength(3);
		expect(deck.discard).toEqual([]);

		const first = drawCards(deck, 2, rng);
		expect(first.drawn).toHaveLength(2);
		expect(first.reshuffled).toBe(false);
		expect(first.deck.draw).toHaveLength(1);

		deck = discardCards(first.deck, first.drawn);
		expect(deck.discard).toHaveLength(2);

		const stopResult = drawCards(deck, 3, rng, { onEmpty: 'stop' });
		expect(stopResult.drawn).toEqual(first.deck.draw);
		expect(stopResult.reshuffled).toBe(false);
		expect(stopResult.deck.discard).toEqual(deck.discard);

		const recycleResult = drawCards(deck, 3, undefined, { onEmpty: 'recycle' });
		expect(recycleResult.drawn).toEqual([...first.deck.draw, ...deck.discard]);
		expect(recycleResult.reshuffled).toBe(true);
		expect(recycleResult.deck.discard).toEqual([]);

		const second = drawCards(deck, 3, rng, { onEmpty: 'reshuffle' });
		expect(second.drawn).toHaveLength(3);
		expect(second.reshuffled).toBe(true);
		expect(second.deck.draw).toHaveLength(0);
		expect(second.deck.discard).toEqual([]);

		// Replaying with the same seed yields the exact same draw sequence
		const rng2 = createGameRandom('deck-seed');
		const deck2 = createDeck(['a', 'b', 'c'], rng2);
		expect(drawCards(deck2, 2, rng2).drawn).toEqual(first.drawn);
	});

	it('validates quantities, preserves resource key types, and executes atomic transfers', () => {
		const wallet: Record<ResourceKey, number> = {
			cash: 500,
			gold: 2,
			silver: 0,
		};
		expect(totalResources(wallet)).toBe(502);
		expect(canAfford(wallet, { cash: 300 })).toBe(true);
		expect(canAfford(wallet, { cash: 600 })).toBe(false);
		expect(canAfford(wallet, { silver: 1 })).toBe(false);
		expect(canAfford(wallet, { cash: -10 })).toBe(false);
		expect(canAfford(wallet, { cash: Number.NaN })).toBe(false);

		expect(spendResources(wallet, { cash: 600 })).toBeNull();
		expect(spendResources(wallet, { cash: -5 })).toBeNull();
		const spent = spendResources(wallet, { cash: 200, gold: 1 });
		expect(spent).toEqual({ cash: 300, gold: 1, silver: 0 });
		expect(addResources(wallet, { cash: -1 })).toBeNull();
		expect(addResources(wallet, { silver: 3, cash: 50 })).toEqual({
			cash: 550,
			gold: 2,
			silver: 3,
		});

		const counterparty: Record<ResourceKey, number> = {
			cash: 25,
			gold: 0,
			silver: 0,
		};
		expect(transferResources(wallet, counterparty, { cash: 600 })).toBeNull();
		expect(transferResources(wallet, counterparty, { cash: -10 })).toBeNull();
		expect(transferResources(wallet, counterparty, { cash: 40 })).toEqual({
			from: { cash: 460, gold: 2, silver: 0 },
			to: { cash: 65, gold: 0, silver: 0 },
		});
	});

	it('appends and diffs bounded logs across JSON clones and evicted prefixes', () => {
		let log: Array<{ id: number; type: string }> = [];
		for (let i = 1; i <= 5; i += 1) {
			log = appendBoundedLog(log, { id: i, type: 'move' }, 4);
		}
		expect(log.map((e) => e.id)).toEqual([2, 3, 4, 5]);

		const serializedPrev = JSON.parse(JSON.stringify(log)) as typeof log;
		let nextLog = appendBoundedLog(log, { id: 6, type: 'move' }, 4);
		nextLog = appendBoundedLog(nextLog, { id: 7, type: 'win' }, 4);

		expect(diffBoundedLog(serializedPrev, nextLog).map((e) => e.id)).toEqual([
			6, 7,
		]);
		expect(diffBoundedLog(nextLog, nextLog)).toEqual([]);
	});
});
