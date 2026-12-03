import type { IncomingMessage, ServerResponse } from 'node:http';
import {
	type BameNodeHandlerOptions,
	createBameNodeHandler,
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
		// Without a parsed body (GET SSE, raw streams) the Node bridge reads `req` itself.
		const { body } = request;
		await nodeHandler.handle(request.raw, reply.raw, {
			body:
				body === undefined
					? undefined
					: Buffer.isBuffer(body)
						? body
						: Buffer.from(
								typeof body === 'string' ? body : JSON.stringify(body),
								'utf8',
							),
		});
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
