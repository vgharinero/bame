import { createBame, lobbyPresenceScope, matchPresenceScope } from '@bame/core';
import { describe, expect, it } from 'vitest';
import { createPresenceStore } from './presence.js';

describe('createPresenceStore', () => {
	it('tracks online status and fills offline defaults for roster playerIds', async () => {
		const bame = createBame({ games: [] });
		const store = createPresenceStore(bame, {
			userId: 'p1',
			scope: lobbyPresenceScope('l1'),
			playerIds: ['p1', 'p2', 'p3'],
		});

		try {
			await Promise.resolve();
			expect(store.getSnapshot()).toMatchObject({
				p1: 'online',
				p2: 'offline',
				p3: 'offline',
			});
			expect(matchPresenceScope('m1')).toBe('match:m1');
		} finally {
			store.destroy();
		}
	});
});
