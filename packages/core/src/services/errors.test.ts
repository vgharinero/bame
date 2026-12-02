import { describe, expect, it, vi } from 'vitest';
import { defineGame } from '../engine/index.js';
import { createBame } from './create-bame.js';
import { bestEffort } from './errors.js';

describe('bestEffort & onError reporting', () => {
	it('falls back to console.error when no reporter is provided and swallows reporter throws', async () => {
		const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		await bestEffort(
			() => {
				throw new Error('boom');
			},
			{ operation: 'test.op', matchId: 'm1' },
		);
		expect(consoleSpy).toHaveBeenCalledTimes(1);
		consoleSpy.mockRestore();

		await expect(
			bestEffort(
				() => {
					throw new Error('boom');
				},
				{ operation: 'test.op' },
				() => {
					throw new Error('reporter failed');
				},
			),
		).resolves.toBeUndefined();
	});

	it('forwards realtime.publish, hooks.onMove, and hooks.onNotify failures to onError without failing moves', async () => {
		const reported: Array<{ message: string; operation: string }> = [];
		const game = defineGame({
			name: 'err-hook-game',
			players: 2,
			setup: () => ({ count: 0 }),
			moves: {
				step: ({ state, notify }) => {
					state.count += 1;
					notify({ to: 'opponents', type: 'ping', message: 'hi' });
				},
			},
		});

		const bame = createBame({
			games: [game],
			realtime: {
				subscribe: () => () => {},
				publish: () => {
					throw new Error('pubsub down');
				},
			},
			hooks: {
				onMove: () => {
					throw new Error('onMove down');
				},
				onNotify: () => {
					throw new Error('onNotify down');
				},
			},
			onError: (err, ctx) => {
				reported.push({
					message: err instanceof Error ? err.message : String(err),
					operation: ctx.operation,
				});
			},
		});

		const lobby = await bame.lobbies.create({ userId: 'a', game: game.name });
		await bame.lobbies.join({ userId: 'b', lobbyId: lobby.id });
		const match = await bame.lobbies.start({ userId: 'a', lobbyId: lobby.id });
		const res = await bame.matches.move({
			matchId: match.id,
			userId: 'a',
			move: 'step',
			args: [],
		});
		expect(res.ok).toBe(true);
		expect(reported.map((r) => r.operation)).toEqual(
			expect.arrayContaining([
				'realtime.publish',
				'hook.onMove',
				'hook.onNotify',
			]),
		);
	});
});
