import type { IncomingMessage, ServerResponse } from 'node:http';
import {
	type BameNodeHandlerOptions,
	copyRequestHeaders,
	createBameNodeHandler,
	resolveRequestUrl,
	writeWebResponse,
} from '@bame/server-node';

export interface BameFetchLike {
	fetch(request: Request): Response | Promise<Response>;
}

export interface FastifyRequestLike {
	raw: IncomingMessage;
	body?: unknown;
}

export interface FastifyReplyLike {
	raw: ServerResponse;
	hijack(): void;
}

export interface FastifyInstanceLike {
	route(options: {
		method: string | string[];
		url: string;
		handler: (
			request: FastifyRequestLike,
			reply: FastifyReplyLike,
		) => Promise<void> | void;
	}): unknown;
}

export interface BameFastifyOptions extends BameNodeHandlerOptions {
	/** Bame Fetch handler (`createBameHandler(...)`) or bare fetch function. */
	handler: BameFetchLike | ((request: Request) => Response | Promise<Response>);
}

/**
 * Create a Fastify route handler bridging `createBameHandler` with proper
 * `reply.hijack()` SSE lifecycle and Fastify body-parser compatibility.
 */
export function createBameFastifyHandler(options: BameFastifyOptions) {
	const basePath = options.path ?? '/api/bame';
	const maxBodyBytes = options.maxBodyBytes ?? 65536;
	const fetchFn =
		typeof options.handler === 'function'
			? options.handler
			: (request: Request) => (options.handler as BameFetchLike).fetch(request);

	const nodeHandler = createBameNodeHandler(fetchFn, {
		path: basePath,
		maxBodyBytes,
		onError: options.onError,
		trustProxy: options.trustProxy,
	});

	return async (
		request: FastifyRequestLike,
		reply: FastifyReplyLike,
	): Promise<void> => {
		reply.hijack();

		// When Fastify's own body parser did not consume `req` (e.g. GET SSE or
		// raw streams), delegate directly to @bame/server-node.
		if (request.body === undefined) {
			await nodeHandler(request.raw, reply.raw);
			return;
		}

		// Fastify already parsed the request body — reconstruct a Web Request.
		const req = request.raw;
		const res = reply.raw;
		const abort = new AbortController();
		let streamError: unknown;
		const disconnect = () => {
			if (!res.writableFinished) abort.abort();
		};
		res.once('close', disconnect);
		req.once('aborted', disconnect);

		try {
			const bodyBytes = Buffer.isBuffer(request.body)
				? request.body
				: Buffer.from(
						typeof request.body === 'string'
							? request.body
							: JSON.stringify(request.body),
						'utf8',
					);
			if (bodyBytes.byteLength > maxBodyBytes) {
				res.writeHead(413, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						ok: false,
						error: 'Request body too large',
						code: 'BODY_TOO_LARGE',
					}),
				);
				return;
			}

			const url = resolveRequestUrl(req, Boolean(options.trustProxy));
			const response = await fetchFn(
				new Request(url, {
					method: req.method ?? 'POST',
					headers: copyRequestHeaders(req),
					body: new Uint8Array(bodyBytes),
					signal: abort.signal,
				}),
			);
			if (abort.signal.aborted) {
				await response.body?.cancel();
				return;
			}
			await writeWebResponse(req, res, response, abort.signal, (err) => {
				streamError = err;
			});
		} catch (error) {
			if (!abort.signal.aborted || streamError) {
				options.onError?.(streamError ?? error, {
					operation: 'fastify-handler',
				});
				if (!res.headersSent) {
					res.writeHead(500, { 'Content-Type': 'application/json' });
					res.end(
						JSON.stringify({ ok: false, error: 'Internal server error' }),
					);
				} else if (!res.destroyed) {
					res.destroy();
				}
			}
		} finally {
			res.off('close', disconnect);
			req.off('aborted', disconnect);
		}
	};
}

/**
 * Fastify plugin registering `GET` and `POST` Bame endpoints at `options.path`
 * (default: `'/api/bame'`).
 */
export async function bameFastifyPlugin(
	fastify: FastifyInstanceLike,
	options: BameFastifyOptions,
): Promise<void> {
	const url = options.path ?? '/api/bame';
	const routeHandler = createBameFastifyHandler(options);
	fastify.route({
		method: ['GET', 'POST'],
		url,
		handler: routeHandler,
	});
}
