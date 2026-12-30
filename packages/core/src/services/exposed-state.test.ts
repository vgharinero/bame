import { afterEach, expect, it, vi } from 'vitest';
import { defineGame } from '../engine/index.js';
import { createBame } from './create-bame.js';
import { createBameHandler } from './network.js';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

const base = {
	players: 2,
	setup: () => ({ hands: { a: 1, b: 2 } }),
	moves: { pass: () => {} },
};

/** The warnings from serving a new game twice, as a hot reload does. */
function warningsFor(
	mode: string,
	options: { publicState?: boolean; view?: () => object } = {},
) {
	vi.stubEnv('NODE_ENV', mode);
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const bame = createBame({
		games: [defineGame({ ...base, name: 'cards', ...options })],
	});
	createBameHandler(bame, { unsafeTrustClientIds: true });
	createBameHandler(bame, { unsafeTrustClientIds: true });
	return warn.mock.calls.map(([message]) => String(message));
}

it('warns once when an online game sends its whole state to every player', () => {
	expect(warningsFor('development')).toEqual([
		expect.stringContaining('Game "cards" has no `view`'),
	]);
});

it('stays quiet with a view, with publicState and in production', () => {
	expect(warningsFor('development', { view: () => ({}) })).toEqual([]);
	expect(warningsFor('development', { publicState: true })).toEqual([]);
	expect(warningsFor('production')).toEqual([]);
});
