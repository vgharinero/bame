/** `[target, type, handler, options?]`; a missing target is skipped. */
export type ListenerSpec = readonly [
	target:
		| Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
		| null
		| undefined,
	type: string,
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous DOM event handlers
	handler: (event: any) => void,
	options?: AddEventListenerOptions,
];

/** Attach every listener and return one function that detaches them all. */
export function attachListeners(specs: readonly ListenerSpec[]): () => void {
	for (const [target, type, handler, options] of specs)
		target?.addEventListener?.(type, handler, options);
	return () => {
		for (const [target, type, handler, options] of specs)
			target?.removeEventListener?.(type, handler, options);
	};
}
