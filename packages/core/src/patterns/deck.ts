import type { GameRandom } from '../engine/random.js';

export interface DeckState<TCard> {
	draw: TCard[];
	discard: TCard[];
}

export type DeckExhaustionPolicy = 'reshuffle' | 'recycle' | 'stop';

export interface DrawCardsOptions {
	/**
	 * Behavior when `draw` empties mid-draw and `discard` is non-empty:
	 * - `'reshuffle'` (default): shuffle `discard` into `draw` (`random` recommended).
	 * - `'recycle'`: move `discard` into `draw` in order without shuffling.
	 * - `'stop'`: stop drawing when `draw` is empty without touching `discard`.
	 */
	onEmpty?: DeckExhaustionPolicy;
}

/**
 * Create a deterministic deck state from an ordered card list, shuffling via
 * `random.shuffle` when provided unless `shuffle: false` is set.
 */
export function createDeck<TCard>(
	cards: readonly TCard[],
	random?: Pick<GameRandom, 'shuffle'>,
	options: { shuffle?: boolean } = {},
): DeckState<TCard> {
	const shouldShuffle = options.shuffle !== false && Boolean(random);
	const draw = shouldShuffle && random ? random.shuffle(cards) : [...cards];
	return { draw, discard: [] };
}

/**
 * Draw up to `count` cards from `deck.draw[0...]`, applying `options.onEmpty`
 * (`'reshuffle'` | `'recycle'` | `'stop'`) when the draw pile empties.
 */
export function drawCards<TCard>(
	deck: DeckState<TCard>,
	count: number,
	random?: Pick<GameRandom, 'shuffle'>,
	options: DrawCardsOptions = {},
): { deck: DeckState<TCard>; drawn: TCard[]; reshuffled: boolean } {
	if (!Number.isInteger(count) || count < 0) {
		throw new RangeError('Draw count must be a non-negative integer');
	}
	const onEmpty = options.onEmpty ?? 'reshuffle';
	let draw = [...deck.draw];
	let discard = [...deck.discard];
	const drawn: TCard[] = [];
	let reshuffled = false;

	for (let i = 0; i < count; i += 1) {
		if (draw.length === 0) {
			if (discard.length === 0 || onEmpty === 'stop') break;
			draw =
				onEmpty === 'reshuffle' && random
					? random.shuffle(discard)
					: [...discard];
			discard = [];
			reshuffled = true;
		}
		const card = draw.shift();
		if (card !== undefined) {
			drawn.push(card);
		}
	}

	return {
		deck: { draw, discard },
		drawn,
		reshuffled,
	};
}

/** Return a new deck state with `cards` appended to `deck.discard`. */
export function discardCards<TCard>(
	deck: DeckState<TCard>,
	cards: readonly TCard[],
): DeckState<TCard> {
	return {
		draw: [...deck.draw],
		discard: [...deck.discard, ...cards],
	};
}
