import { createBame, lobbyPresenceScope } from '@bame/core';
import { createDevtoolsStore, withNetworkSimulation } from '@bame/devtools';
import { createPresenceStore } from '@bame/vanilla';
import { describe, expect, it } from 'vitest';

describe('createPresenceStore + withNetworkSimulation', () => {
	it('overrides self and opponent presence and cleanly reverts back to real', async () => {
		const bame = createBame({ games: [] });
		const scope = lobbyPresenceScope('l-sim');
		const devtools = createDevtoolsStore();
		const runtime = withNetworkSimulation(bame, devtools);
		const presence = createPresenceStore(runtime, {
			userId: 'p1',
			scope,
			playerIds: ['p1', 'p2'],
		});

		try {
			await Promise.resolve();
			expect(presence.getSnapshot()).toEqual({ p1: 'online', p2: 'offline' });

			// Override self (`p1`) -> offline, and opponent (`p2`) -> online.
			devtools.setOverride('presence.p1', 'offline');
			devtools.setOverride('presence.p2', 'online');
			await Promise.resolve();
			expect(presence.getSnapshot()).toEqual({ p1: 'offline', p2: 'online' });

			// Resetting overrides reverts both cleanly back to real state.
			devtools.resetOverrides();
			await Promise.resolve();
			expect(presence.getSnapshot()).toEqual({ p1: 'online', p2: 'offline' });
		} finally {
			presence.destroy();
		}
	});
});
