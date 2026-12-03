export type ResourceBundle<K extends string = string> = Record<K, number>;

/** Return `true` when every defined quantity is a finite non-negative number. */
export function isValidResourceQuantities<K extends string>(
	quantities: Readonly<Partial<Record<K, number>>>,
): boolean {
	for (const rawAmount of Object.values(quantities)) {
		if (rawAmount === undefined) continue;
		if (
			typeof rawAmount !== 'number' ||
			!Number.isFinite(rawAmount) ||
			rawAmount < 0
		) {
			return false;
		}
	}
	return true;
}

/** Sum all numeric quantities in a resource/currency bundle. */
export function totalResources<K extends string>(
	bundle: Readonly<Partial<Record<K, number>>>,
): number {
	let sum = 0;
	for (const value of Object.values(bundle)) {
		if (typeof value === 'number' && Number.isFinite(value)) {
			sum += value;
		}
	}
	return sum;
}

/** Return `true` when `balance` covers every required amount in `cost`. */
export function canAfford<K extends string>(
	balance: Readonly<Partial<Record<K, number>>>,
	cost: Readonly<Partial<Record<K, number>>>,
): boolean {
	if (!isValidResourceQuantities(cost)) return false;
	for (const [key, rawAmount] of Object.entries(cost)) {
		if (rawAmount === undefined) continue;
		const available = (balance as Record<string, number | undefined>)[key] ?? 0;
		if (!Number.isFinite(available) || available < (rawAmount as number)) {
			return false;
		}
	}
	return true;
}

/**
 * Return a new resource bundle adding finite non-negative quantities from `delta`.
 * Returns `null` if any delta quantity is negative or non-finite.
 */
export function addResources<
	TBalance extends Partial<Record<string, number>>,
	K extends string = keyof TBalance & string,
>(
	balance: Readonly<TBalance>,
	delta: Readonly<Partial<Record<K, number>>>,
): TBalance | null {
	if (!isValidResourceQuantities(delta)) return null;
	return applyDelta(balance, delta, 1);
}

/** Copy `balance` with each numeric quantity of `delta` added `sign` times. */
function applyDelta<TBalance extends Partial<Record<string, number>>>(
	balance: Readonly<TBalance>,
	delta: Readonly<Partial<Record<string, number>>>,
	sign: 1 | -1,
): TBalance {
	const next = { ...balance } as Record<string, number>;
	for (const [key, amount] of Object.entries(delta))
		if (typeof amount === 'number')
			next[key] = (next[key] ?? 0) + sign * amount;
	return next as TBalance;
}

/**
 * Subtract `cost` from `balance` atomically. Returns `null` if `balance`
 * cannot cover `cost` or any quantity in `cost` is negative/non-finite.
 */
export function spendResources<
	TBalance extends Partial<Record<string, number>>,
	K extends string = keyof TBalance & string,
>(
	balance: Readonly<TBalance>,
	cost: Readonly<Partial<Record<K, number>>>,
): TBalance | null {
	if (!canAfford(balance, cost as Readonly<Partial<Record<K, number>>>)) {
		return null;
	}
	return applyDelta(balance, cost, -1);
}

/**
 * Atomically transfer finite non-negative `amount` from `from` to `to`.
 * Returns `null` when `from` lacks sufficient resources or `amount` is invalid.
 */
export function transferResources<
	TBalance extends Partial<Record<string, number>>,
	K extends string = keyof TBalance & string,
>(
	from: Readonly<TBalance>,
	to: Readonly<TBalance>,
	amount: Readonly<Partial<Record<K, number>>>,
): { from: TBalance; to: TBalance } | null {
	const nextFrom = spendResources(from, amount);
	if (!nextFrom) return null;
	const nextTo = addResources(to, amount);
	if (!nextTo) return null;
	return { from: nextFrom, to: nextTo };
}
