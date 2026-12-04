import { once } from 'node:events';
import http from 'node:http';
import http2 from 'node:http2';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { createBameNodeHandler } from './node-handler.js';

const servers: http.Server[] = [];
async function serve(
	handler: Parameters<typeof createBameNodeHandler>[0],
	options: Parameters<typeof createBameNodeHandler>[1] = {},
) {
	const server = http.createServer(createBameNodeHandler(handler, options));
	servers.push(server);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	return `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
}
afterEach(async () => {
	for (const server of servers.splice(0)) {
		const closed = new Promise<void>((resolve, reject) =>
			server.close((error) => (error ? reject(error) : resolve())),
		);
		server.closeAllConnections();
		await closed;
	}
});

it('routes exact paths, forwards request headers/body and response cookies', async () => {
	const handler = vi.fn(async (request: Request) => {
		const response = Response.json({
			body: await request.json(),
			identity: request.headers.get('x-bame-user-id'),
		});
		response.headers.append('set-cookie', 'one=1');
		response.headers.append('set-cookie', 'two=2');
		return response;
	});
	const origin = await serve(handler);
	expect((await fetch(`${origin}/api/bame-other`)).status).toBe(404);
	const response = await fetch(`${origin}/api/bame?query=1`, {
		method: 'POST',
		headers: { 'x-bame-user-id': 'guest' },
		body: JSON.stringify({ test: true }),
	});
	expect(await response.json()).toEqual({
		body: { test: true },
		identity: 'guest',
	});
	expect(response.headers.getSetCookie()).toEqual(['one=1', 'two=2']);
	expect(handler).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
	'returns 413 before invoking the handler for oversized bodies (content-length=%s)',
	async (length) => {
		const handler = vi.fn(() => Response.json({ ok: true }));
		const origin = await serve(handler, { maxBodyBytes: 16 });
		const response = await new Promise<{ status: number; text: string }>(
			(resolve, reject) => {
				const request = http.request(
					`${origin}/api/bame`,
					{ method: 'POST', headers: length ? { 'content-length': '32' } : {} },
					(response) => {
						let text = '';
						response.on('data', (chunk) => {
							text += chunk;
						});
						response.on('end', () =>
							resolve({ status: response.statusCode!, text }),
						);
					},
				);
				request.on('error', reject);
				request.write('x'.repeat(32));
				request.end();
			},
		);
		expect(response.status).toBe(413);
		expect(JSON.parse(response.text).code).toBe('BODY_TOO_LARGE');
		expect(handler).not.toHaveBeenCalled();
	},
);

it('cancels a blocked response stream and aborts its request on disconnect', async () => {
	let cancelled!: () => void;
	const stopped = new Promise<void>((resolve) => {
		cancelled = resolve;
	});
	let signal!: AbortSignal;
	const origin = await serve((request) => {
		signal = request.signal;
		return new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('ready'));
				},
				cancel() {
					cancelled();
				},
			}),
		);
	});
	const response = await fetch(`${origin}/api/bame`);
	const reader = response.body!.getReader();
	await reader.read();
	await reader.cancel();
	await stopped;
	expect(signal.aborted).toBe(true);
});

it('reports exceptions safely even if the reporter itself throws', async () => {
	const onError = vi.fn(() => {
		throw new Error('Reporting failed');
	});
	const origin = await serve(
		() => {
			throw new Error('Private diagnostic');
		},
		{ onError },
	);
	const response = await fetch(`${origin}/api/bame`);
	expect(response.status).toBe(500);
	expect(await response.json()).toEqual({
		ok: false,
		code: 'INTERNAL_ERROR',
		error: 'Server error',
	});
	expect(onError).toHaveBeenCalledTimes(1);
});

it('applies backpressure rather than exhausting a fast producer for a paused client', async () => {
	let produced = 0;
	let cancel!: () => void;
	const cancelled = new Promise<void>((resolve) => {
		cancel = resolve;
	});
	const chunk = new Uint8Array(65536);
	const origin = await serve(
		() =>
			new Response(
				new ReadableStream({
					pull(controller) {
						controller.enqueue(chunk);
						if (++produced === 1000) controller.close();
					},
					cancel() {
						cancel();
					},
				}),
			),
	);
	const request = http.get(`${origin}/api/bame`);
	const [response] = (await once(request, 'response')) as [
		http.IncomingMessage,
	];
	response.pause();
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(produced).toBeLessThan(1000);
	request.destroy();
	await cancelled;
});

it('reports a failed producer even when pipeline cleanup closes the response socket', async () => {
	const onError = vi.fn();
	const origin = await serve(
		() =>
			new Response(
				new ReadableStream({
					pull(controller) {
						controller.error(new Error('Producer failed'));
					},
				}),
			),
		{ onError },
	);
	await fetch(`${origin}/api/bame`)
		.then((response) => response.text())
		.catch(() => {});
	expect(onError).toHaveBeenCalledWith(
		expect.objectContaining({ message: 'Producer failed' }),
		{ operation: 'http.node' },
	);
});

it('resolves forwarded HTTPS proxy URLs only when trustProxy is enabled', async () => {
	const seen: string[] = [];
	const direct = await serve((request) => {
		seen.push(request.url);
		return Response.json({ url: request.url });
	});
	await fetch(`${direct}/api/bame`, {
		headers: {
			'x-forwarded-proto': 'https',
			'x-forwarded-host': 'proxy.example',
		},
	});
	expect(seen[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/bame$/);

	const proxied = await serve(
		(request) => Response.json({ url: request.url }),
		{ trustProxy: true },
	);
	const ok = await fetch(`${proxied}/api/bame?x=1`, {
		headers: {
			'x-forwarded-proto': 'https, http',
			'x-forwarded-host': 'proxy.example:8443, internal.local',
		},
	});
	expect(await ok.json()).toEqual({
		url: 'https://proxy.example:8443/api/bame?x=1',
	});
	const invalid = await fetch(`${proxied}/api/bame`, {
		headers: { 'x-forwarded-host': 'bad host/path' },
	});
	expect(invalid.status).toBe(400);
});

it('handles HTTP/2 requests, pseudo-headers, hop-by-hop response headers, and 413', async () => {
	const handler = createBameNodeHandler(
		async (request) =>
			Response.json(
				{
					url: request.url,
					body: await request.json(),
					identity: request.headers.get('x-bame-user-id'),
				},
				{
					headers: {
						Connection: 'keep-alive',
						'Keep-Alive': 'timeout=5',
						'Transfer-Encoding': 'chunked',
						'X-Custom': 'ok',
					},
				},
			),
		{ maxBodyBytes: 64 },
	);
	const server = http2.createServer((req, res) => {
		void handler(
			req as unknown as http.IncomingMessage,
			res as unknown as http.ServerResponse,
		);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const port = (server.address() as import('node:net').AddressInfo).port;
	const client = http2.connect(`http://127.0.0.1:${port}`);

	try {
		const postResult = await new Promise<{
			status: number;
			headers: http2.IncomingHttpHeaders;
			text: string;
		}>((resolve, reject) => {
			const req = client.request({
				':method': 'POST',
				':path': '/api/bame?h2=1',
				':scheme': 'https',
				':authority': `lan.example:${port}`,
				'content-type': 'application/json',
				'x-bame-user-id': 'alice',
			});
			let status = 0;
			let headers: http2.IncomingHttpHeaders = {};
			let text = '';
			req.on('response', (resHeaders) => {
				status = Number(resHeaders[':status']);
				headers = resHeaders;
			});
			req.on('data', (chunk) => {
				text += chunk;
			});
			req.on('end', () => resolve({ status, headers, text }));
			req.on('error', reject);
			req.end(JSON.stringify({ ok: true }));
		});

		expect(postResult.status).toBe(200);
		expect(postResult.headers['x-custom']).toBe('ok');
		expect(postResult.headers.connection).toBeUndefined();
		expect(JSON.parse(postResult.text)).toEqual({
			url: `https://lan.example:${port}/api/bame?h2=1`,
			body: { ok: true },
			identity: 'alice',
		});

		const tooLargeResult = await new Promise<{ status: number; text: string }>(
			(resolve, reject) => {
				const req = client.request({
					':method': 'POST',
					':path': '/api/bame',
					'content-type': 'application/json',
				});
				let status = 0;
				let text = '';
				req.on('response', (resHeaders) => {
					status = Number(resHeaders[':status']);
				});
				req.on('data', (chunk) => {
					text += chunk;
				});
				req.on('end', () => resolve({ status, text }));
				req.on('error', reject);
				req.end('x'.repeat(128));
			},
		);

		expect(tooLargeResult.status).toBe(413);
		expect(JSON.parse(tooLargeResult.text).code).toBe('BODY_TOO_LARGE');
	} finally {
		client.close();
		await new Promise<void>((resolve, reject) =>
			server.close((err) => (err ? reject(err) : resolve())),
		);
	}
});

it('resolves https URLs on encrypted sockets and still honors trustProxy overrides', async () => {
	const seen: string[] = [];
	const runWithSocket = async (
		trustProxy: boolean,
		headers: Record<string, string>,
	) => {
		const handler = createBameNodeHandler(
			(request) => {
				seen.push(request.url);
				return Response.json({ url: request.url });
			},
			{ trustProxy },
		);
		const req = {
			method: 'GET',
			url: '/api/bame',
			httpVersionMajor: 1,
			headers: { host: '192.168.1.136:5173', ...headers },
			socket: { encrypted: true },
			once: vi.fn(),
			removeListener: vi.fn(),
			resume: vi.fn(),
		} as unknown as http.IncomingMessage;
		const stream = new PassThrough();
		const res = Object.assign(stream, {
			statusCode: 200,
			setHeader: vi.fn(),
			flushHeaders: vi.fn(),
			writeHead: vi.fn(),
		}) as unknown as http.ServerResponse;
		await handler(req, res);
	};

	await runWithSocket(false, { 'x-forwarded-proto': 'http' });
	expect(seen[0]).toBe('https://192.168.1.136:5173/api/bame');

	await runWithSocket(true, {
		'x-forwarded-proto': 'http',
		'x-forwarded-host': 'proxy.local',
	});
	expect(seen[1]).toBe('http://proxy.local/api/bame');
});

it('falls through when Connect mounts it as a sub-app (`fn.handle(req, res, next)`)', async () => {
	const middleware = createBameNodeHandler(async () => new Response('api'));
	// Connect (Vite, Express) treats a function with a `.handle` method as a
	// sub-app and calls `handle(req, res, next)` with a bare `next`.
	const server = http.createServer((req, res) =>
		middleware.handle(req, res, () => res.end('next')),
	);
	servers.push(server);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
	expect(await (await fetch(`${base}/index.html`)).text()).toBe('next');
	expect(
		await (await fetch(`${base}/api/bame`, { method: 'POST' })).text(),
	).toBe('api');
});
