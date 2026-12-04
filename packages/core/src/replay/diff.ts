export type StatePath = (string | number)[];

export interface StateDiff {
	path: StatePath;
	op: 'add' | 'remove' | 'replace';
	before?: unknown;
	after?: unknown;
}

export interface DiffStateOptions {
	/**
	 * Paths to skip. A string matches the dot-joined path exactly or any path
	 * below it (`'log'` skips `log.3.text`); a RegExp is tested against the
	 * dot-joined path.
	 */
	ignore?: readonly (string | RegExp)[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Structural JSON diff between two states. Paths are emitted in a
 * deterministic order (object keys sorted, arrays by index). A property whose
 * value is `undefined` is treated exactly like a missing property.
 */
export function diffState(
	a: unknown,
	b: unknown,
	options: DiffStateOptions = {},
): StateDiff[] {
	const ignore = options.ignore ?? [];
	const ignored = (path: StatePath) => {
		if (ignore.length === 0 || path.length === 0) return false;
		const joined = path.join('.');
		return ignore.some((rule) =>
			typeof rule === 'string'
				? joined === rule || joined.startsWith(`${rule}.`)
				: rule.test(joined),
		);
	};
	const out: StateDiff[] = [];

	const walk = (before: unknown, after: unknown, path: StatePath) => {
		if (ignored(path)) return;
		if (before === undefined && after === undefined) return;
		if (before === undefined) {
			out.push({ path, op: 'add', after });
			return;
		}
		if (after === undefined) {
			out.push({ path, op: 'remove', before });
			return;
		}
		if (Array.isArray(before) && Array.isArray(after)) {
			const length = Math.max(before.length, after.length);
			for (let i = 0; i < length; i++)
				walk(
					i < before.length ? before[i] : undefined,
					i < after.length ? after[i] : undefined,
					[...path, i],
				);
			return;
		}
		if (isRecord(before) && isRecord(after)) {
			const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
			for (const key of [...keys].sort())
				walk(
					Object.hasOwn(before, key) ? before[key] : undefined,
					Object.hasOwn(after, key) ? after[key] : undefined,
					[...path, key],
				);
			return;
		}
		if (before !== after) out.push({ path, op: 'replace', before, after });
	};

	walk(a, b, []);
	return out;
}
