import { BameError } from '../engine/errors.js';

/** Check the `limit` of a list. */
export function assertLimit(limit: number | undefined): void {
	if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
		throw new BameError({
			code: 'INVALID_REQUEST',
			message: 'limit must be a positive integer',
		});
}

export interface ErrorContext {
	operation: string;
	matchId?: string;
	eventId?: string;
}
export type ErrorReporter = (error: unknown, context: ErrorContext) => void;
export async function bestEffort(
	work: () => unknown | Promise<unknown>,
	context: ErrorContext,
	onError?: ErrorReporter,
): Promise<void> {
	try {
		await work();
	} catch (error) {
		try {
			if (onError) onError(error, context);
			else console.error('[bame]', context, error);
		} catch {
			/* Reporting cannot change a committed action. */
		}
	}
}
