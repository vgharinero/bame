import { describe, expect, it } from 'vitest';
import { VersionConflictError } from '../store/types.js';
import { MAX_CONFLICT_ATTEMPTS, retryOnConflict } from './conflicts.js';

const conflict = () => new VersionConflictError('lobbies', 'l1', 1, 2);

describe('retryOnConflict', () => {
	it('retries lost races and returns the first success', async () => {
		let calls = 0;
		const result = await retryOnConflict(async () => {
			if (++calls < 3) throw conflict();
			return 'ok';
		});
		expect(result).toBe('ok');
		expect(calls).toBe(3);
	});

	it('throws CONFLICT or returns the fallback once attempts run out', async () => {
		let calls = 0;
		await expect(
			retryOnConflict(async () => {
				calls++;
				throw conflict();
			}, 'busy'),
		).rejects.toMatchObject({ code: 'CONFLICT', message: 'busy' });
		expect(calls).toBe(MAX_CONFLICT_ATTEMPTS);
		await expect(
			retryOnConflict(
				async () => {
					throw conflict();
				},
				() => 'fallback',
			),
		).resolves.toBe('fallback');
	});

	it('never retries other errors', async () => {
		let calls = 0;
		await expect(
			retryOnConflict(async () => {
				calls++;
				throw new Error('boom');
			}),
		).rejects.toThrow('boom');
		expect(calls).toBe(1);
	});
});
