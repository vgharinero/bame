import { useState } from 'react';

/**
 * Store multi-step UI selection bound to an explicit `scope` key (e.g.
 * `${userId}:${turn.number}:${phase}`). Automatically resets to `initial`
 * when `scope` changes without extra `useEffect` passes.
 */
export function useScopedSelection<TSelection>(
	scope: string,
	initial: TSelection,
) {
	const [record, setRecord] = useState<{ scope: string; value: TSelection }>(
		() => ({
			scope,
			value: initial,
		}),
	);

	const value = record.scope === scope ? record.value : initial;

	function setValue(next: TSelection | ((previous: TSelection) => TSelection)) {
		setRecord((current) => {
			const base = current.scope === scope ? current.value : initial;
			const resolved =
				typeof next === 'function'
					? (next as (prev: TSelection) => TSelection)(base)
					: next;
			return { scope, value: resolved };
		});
	}

	function reset() {
		setRecord({ scope, value: initial });
	}

	return [value, setValue, reset] as const;
}
