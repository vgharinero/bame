import {
	createBame,
	createBameClient,
	createBameHandler,
	defineGame,
} from '@bame/core';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { bameFastifyPlugin } from './index';

const game = defineGame({
	name: 'fastify-counter',
	players: 2,
	setup: () => ({ count: 0 }),
	moves: {
		inc: ({ state }) => {
			state.count += 1;
		},
	},
});

describe('@bame/server-fastify', () => {
	it('serves RPC POST, realtime SSE GET, and 413 body limits through Fastify', async () => {
		const serverBame = createBame({ games: [game] });
		const handler = createBameHandler(serverBame, {
			unsafeTrustClientIds: true,
		});

		const fastify = Fastify({ forceCloseConnections: true });
		await fastify.register(bameFastifyPlugin, {
			handler,
			maxBodyBytes: 2048,
		});

		const address = await fastify.listen({ port: 0, host: '127.0.0.1' });
		try {
			const clientA = createBameClient({
				url: `${address}/api/bame`,
				userId: 'alice',
			});
			const clientB = createBameClient({
				url: `${address}/api/bame`,
				userId: 'bob',
			});

			const lobby = await clientA.lobbies.create({
				userId: 'alice',
				game: 'fastify-counter',
			});
			await clientB.lobbies.join({ userId: 'bob', lobbyId: lobby.id });
			const match = await clientA.lobbies.start({
				userId: 'alice',
				lobbyId: lobby.id,
			});

			const seenCounts: number[] = [];
			const unsub = clientB.matches.subscribe<{ count: number }>(
				match.id,
				'bob',
				(view) => {
					seenCounts.push(view.state.count);
				},
			);

			await new Promise((r) => setTimeout(r, 80));
			const moveRes = await clientA.matches.move({
				userId: 'alice',
				matchId: match.id,
				move: 'inc',
			});
			expect(moveRes.ok).toBe(true);
			await new Promise((r) => setTimeout(r, 80));
			expect(seenCounts).toContain(1);
			unsub();

			// Enforces maxBodyBytes (413 BODY_TOO_LARGE)
			const oversized = await fetch(`${address}/api/bame`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ pad: 'x'.repeat(3000) }),
			});
			expect(oversized.status).toBe(413);
			expect(await oversized.json()).toMatchObject({
				ok: false,
				code: 'BODY_TOO_LARGE',
			});
		} finally {
			await fastify.close();
		}
	});
});
