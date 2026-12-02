/**
 * Append one or more entries to an ordered event log and trim to at most
 * `maxEntries` most-recent entries.
 */
export function appendBoundedLog<TEntry>(
	log: readonly TEntry[],
	entries: TEntry | readonly TEntry[],
	maxEntries = 60,
): TEntry[] {
	if (maxEntries <= 0) return [];
	const incoming = Array.isArray(entries) ? entries : [entries];
	const combined = [...log, ...incoming];
	return combined.length > maxEntries ? combined.slice(-maxEntries) : combined;
}

/**
 * Extract only newly appended entries when transitioning from `prevLog` to
 * `nextLog`, handling both serialized snapshots (`JSON` cloned objects) and
 * sliding-window log caps where older entries drop off the front.
 */
export function diffBoundedLog<TEntry>(
	prevLog: readonly TEntry[],
	nextLog: readonly TEntry[],
	getSignature: (entry: TEntry) => string = (entry) => JSON.stringify(entry),
): readonly TEntry[] {
	if (nextLog === prevLog || nextLog.length === 0) return [];
	if (prevLog.length === 0) return nextLog;

	const prevLast = prevLog[prevLog.length - 1];
	const directIndex = nextLog.lastIndexOf(prevLast);
	if (directIndex >= 0) return nextLog.slice(directIndex + 1);

	if (nextLog.length < prevLog.length) return [];

	const prevSigs = prevLog.map(getSignature);
	const nextSigs = nextLog.map(getSignature);
	const maxOverlap = Math.min(prevSigs.length, nextSigs.length);

	for (let overlap = maxOverlap; overlap >= 1; overlap -= 1) {
		let matched = true;
		const prevStart = prevSigs.length - overlap;
		for (let i = 0; i < overlap; i += 1) {
			if (prevSigs[prevStart + i] !== nextSigs[i]) {
				matched = false;
				break;
			}
		}
		if (matched) return nextLog.slice(overlap);
	}

	return nextLog.length > prevLog.length ? nextLog.slice(prevLog.length) : [];
}
