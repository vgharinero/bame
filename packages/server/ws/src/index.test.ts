import { createServer, type IncomingMessage } from 'node:http';
import {
	createBame,
	createBameClient,
	createBameHandler,
	defineGame,
} from '@bame/core';
import { describe, expect, it } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import {
	attachBameWebSocketServer,
	createBameWebSocketFetch,
	type WebSocketLike,
} from './index';

const game = defineGame({
	name: 'ws-counter',
	players: 2,
	setup: () => ({ count: 0 }),
	moves: {
		inc: ({ state }) => {
			state.count += 1;
		},
	},
});

describe('@bame/server-ws', () => {
	it('multiplexes Bame RPCs and realtime streams end-to-end over WebSockets', async () => {
		const serverBame = createBame({ games: [game] });
		const handler = createBameHandler(serverBame, {
			unsafeTrustClientIds: true,
		});

		const httpServer = createServer();
		const wss = new WebSocketServer({ server: httpServer, path: '/api/bame' });
		attachBameWebSocketServer(wss, handler);

		await new Promise<void>((resolve) => {
			httpServer.listen(0, '127.0.0.1', () => resolve());
		});
		const addr = httpServer.address();
		if (!addr || typeof addr === 'string') {
			throw new Error('Expected TCP port address');
		}
		const wsUrl = `ws://127.0.0.1:${addr.port}/api/bame`;

		try {
			const wsFetchA = createBameWebSocketFetch({
				url: wsUrl,
				WebSocket: WebSocket as unknown as new (url: string) => WebSocketLike,
			});
			const wsFetchB = createBameWebSocketFetch({
				url: wsUrl,
				WebSocket: WebSocket as unknown as new (url: string) => WebSocketLike,
			});

			const clientA = createBameClient({
				url: 'http://bame.ws/api/bame',
				fetch: wsFetchA,
				userId: 'alice',
			});
			const clientB = createBameClient({
				url: 'http://bame.ws/api/bame',
				fetch: wsFetchB,
				userId: 'bob',
			});

			const lobby = await clientA.lobbies.create({
				userId: 'alice',
				game: 'ws-counter',
			});
			await clientB.lobbies.join({ userId: 'bob', lobbyId: lobby.id });
			const match = await clientA.lobbies.start({
				userId: 'alice',
				lobbyId: lobby.id,
			});

			const counts: number[] = [];
			const unsub = clientB.matches.subscribe<{ count: number }>(
				match.id,
				'bob',
				(view) => {
					counts.push(view.state.count);
				},
			);

			await new Promise((r) => setTimeout(r, 80));
			const res = await clientA.matches.move({
				userId: 'alice',
				matchId: match.id,
				move: 'inc',
			});
			expect(res.ok).toBe(true);
			await new Promise((r) => setTimeout(r, 80));
			expect(counts).toContain(1);
			unsub();
		} finally {
			for (const client of wss.clients) client.close();
			await new Promise<void>((resolve) => {
				wss.close(() => httpServer.close(() => resolve()));
			});
		}
	});

	it('does not let a client frame override the headers of its connection', async () => {
		let connect: (socket: WebSocketLike) => void = () => {};
		let receive: (data: unknown) => void = () => {};
		const seen = new Promise<string | null>((resolve) => {
			attachBameWebSocketServer(
				{
					on: (_event, listener) => {
						connect = listener;
					},
				},
				(request) => {
					resolve(request.headers.get('x-user-id'));
					return new Response();
				},
				{ getRequestHeaders: () => ({ 'x-user-id': 'eve' }) },
			);
		});
		connect({
			readyState: 1,
			send: () => {},
			on: (event, listener) => {
				if (event === 'message') receive = listener;
			},
		});
		receive(
			JSON.stringify({
				type: 'request',
				id: '1',
				method: 'GET',
				url: '/api/bame',
				headers: { 'X-User-Id': 'alice' },
			}),
		);
		expect(await seen).toBe('eve');
	});

	it.each([
		['its own site', 'https://play.example', undefined, 200],
		['another site', 'https://evil.example', undefined, 403],
		['a sandboxed page', 'null', undefined, 403],
		['no browser', undefined, undefined, 200],
		['an allowed site', 'https://app.example', ['https://app.example'], 200],
	])(
		'answers a connection from %s that is identified by its cookie',
		async (_from, origin, allowedOrigins, status) => {
			const handler = createBameHandler(createBame({ games: [game] }), {
				getUserId: (request) => request.headers.get('cookie'),
				allowedOrigins,
			});
			let connect: (socket: WebSocketLike, request?: IncomingMessage) => void =
				() => {};
			attachBameWebSocketServer(
				{
					on: (_event, listener) => {
						connect = listener;
					},
				},
				handler,
				{
					getRequestHeaders: (upgrade) => ({
						cookie: upgrade?.headers.cookie ?? '',
					}),
				},
			);
			const reply = await new Promise<{ status: number }>((resolve) => {
				connect(
					{
						readyState: 1,
						send: (data: string) => resolve(JSON.parse(data)),
						on: (event, listener) => {
							if (event !== 'message') return;
							listener(
								JSON.stringify({
									type: 'request',
									id: '1',
									method: 'POST',
									url: '/api/bame',
									headers: {
										'content-type': 'application/json',
										origin: 'http://bame.ws',
									},
									body: JSON.stringify({
										service: 'matches',
										method: 'list',
										args: [{ userId: 'alice' }],
									}),
								}),
							);
						},
					},
					{
						headers: { host: 'play.example', cookie: 'alice', origin },
					} as IncomingMessage,
				);
			});
			expect(reply.status).toBe(status);
		},
	);
});
