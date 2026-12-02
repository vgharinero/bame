import { createBame, defineGame } from '@bame/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createLeaderboardStore,
	createProfileStore,
	createProfilesStore,
} from './profile.js';

const testGame = defineGame({
	name: 'vanilla-profile-game',
	players: 2,
	setup: () => ({ ok: true }),
	moves: {
		win: ({ events, player }) => {
			events.endGame({ winner: player.id });
		},
	},
});

afterEach(() => {
	vi.useRealTimers();
});

describe('profile stores', () => {
	it('loads/updates single profile, polls batch profiles monotonically, and queries leaderboard', async () => {
		vi.useFakeTimers();
		const bame = createBame({ games: [testGame] });
		await bame.profiles.update('p1', { displayName: 'One' });
		await bame.profiles.update('p2', { displayName: 'Two' });

		const single = createProfileStore(bame, 'p1', testGame.name);
		const batch = createProfilesStore(bame, ['p1', 'p2'], {
			pollIntervalMs: 100,
		});
		const board = createLeaderboardStore(bame);

		try {
			await vi.advanceTimersByTimeAsync(10);
			expect(single.getSnapshot().profile?.displayName).toBe('One');
			expect(single.getSnapshot().stats?.wins).toBe(0);
			expect(batch.getSnapshot().p2?.displayName).toBe('Two');

			await single.updateProfile({ displayName: 'One Updated' });
			expect(single.getSnapshot().profile?.displayName).toBe('One Updated');

			await bame.profiles.update('p2', { displayName: 'Two Updated' });
			await vi.advanceTimersByTimeAsync(100);
			expect(batch.getSnapshot().p2?.displayName).toBe('Two Updated');

			await board.refresh();
			expect(board.getSnapshot().profiles.length).toBeGreaterThanOrEqual(2);
		} finally {
			single.destroy();
			batch.destroy();
			board.destroy();
		}
	});
});
