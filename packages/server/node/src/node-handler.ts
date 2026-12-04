import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ErrorReporter } from '@bame/core';
import {
	copyRequestHeaders,
	resolveRequestUrl,
	writeWebResponse,
} from './http-bridge.js';

export interface BameNodeHandlerOptions {
	path?: string;
	maxBodyBytes?: number;
	onError?: ErrorReporter;
	trustProxy?: boolean;
}

/** Copy bytes into a standalone `ArrayBuffer` (Node buffers may share a pool). */
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
	new Uint8Array(bytes).buffer;

export interface BameNodeRequestOptions {
	/** Connect-style fallthrough for requests outside `path`. */
	next?: () => void;
	/** Body already consumed by a framework parser; `req` is not read again. */
	body?: Uint8Array;
}

/**
 * Node/Connect bridge with bounded bodies, backpressure, and disconnect
 * cleanup. The returned middleware also exposes `handle(req, res, { body })`
 * for frameworks that parse the body themselves (e.g. Fastify).
 */
export function createBameNodeHandler(
	fetch: (request: Request) => Response | Promise<Response>,
	options: BameNodeHandlerOptions = {},
) {
	const basePath = options.path ?? '/api/bame';
	const maxBodyBytes = options.maxBodyBytes ?? 65536;
	if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1)
		throw new Error('maxBodyBytes must be a positive safe integer');
	const handle = async (
		req: IncomingMessage,
		res: ServerResponse,
		requestOptions: BameNodeRequestOptions | (() => void) = {},
	): Promise<void> => {
		// Connect mounts anything with a `.handle` function as a sub-app and calls
		// `fn.handle(req, res, next)`, so a bare `next` must fall through too.
		const { next, body: parsedBody } =
			typeof requestOptions === 'function'
				? { next: requestOptions, body: undefined }
				: requestOptions;
		const abort = new AbortController();
		let streamError: unknown;
		const disconnect = () => {
			if (!res.writableFinished) abort.abort();
		};
		res.once('close', disconnect);
		req.once('aborted', disconnect);
		try {
			let url: URL;
			try {
				url = resolveRequestUrl(req, Boolean(options.trustProxy));
			} catch {
				res.writeHead(400);
				res.end();
				return;
			}
			if (url.pathname !== basePath) {
				if (next) next();
				else {
					res.writeHead(404);
					res.end();
				}
				return;
			}
			const tooLarge = () => {
				const headers: Record<string, string> = {
					'Content-Type': 'application/json',
				};
				if (req.httpVersionMajor < 2) headers.Connection = 'close';
				res.writeHead(413, headers);
				res.end(
					JSON.stringify({
						ok: false,
						error: 'Request body too large',
						code: 'BODY_TOO_LARGE',
					}),
				);
				req.resume();
			};
			let body: ArrayBuffer | undefined =
				parsedBody && toArrayBuffer(parsedBody);
			if (parsedBody && parsedBody.byteLength > maxBodyBytes) {
				tooLarge();
				return;
			}
			if (!parsedBody && req.method === 'POST') {
				if (Number(req.headers['content-length']) > maxBodyBytes) {
					tooLarge();
					return;
				}
				const chunks: Buffer[] = [];
				let size = 0;
				// Returning from the default iterator destroys the socket before a 413 can flush.
				for await (const chunk of req.iterator({ destroyOnReturn: false })) {
					const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
					size += buffer.length;
					if (size > maxBodyBytes) {
						tooLarge();
						return;
					}
					chunks.push(buffer);
				}
				body = toArrayBuffer(Buffer.concat(chunks, size));
			}
			const response = await fetch(
				new Request(url, {
					method: req.method,
					headers: copyRequestHeaders(req),
					body,
					signal: abort.signal,
				}),
			);
			if (abort.signal.aborted) {
				await response.body?.cancel();
				return;
			}
			await writeWebResponse(req, res, response, abort.signal, (error) => {
				streamError = error;
			});
		} catch (error) {
			if (!abort.signal.aborted || streamError) {
				try {
					options.onError?.(streamError ?? error, { operation: 'http.node' });
				} catch {
					/* Reporting cannot prevent cleanup. */
				}
				if (!res.headersSent) {
					res.writeHead(500, { 'Content-Type': 'application/json' });
					res.end(
						JSON.stringify({
							ok: false,
							error: 'Server error',
							code: 'INTERNAL_ERROR',
						}),
					);
				} else if (!res.destroyed) res.destroy();
			}
		} finally {
			res.removeListener('close', disconnect);
			req.removeListener('aborted', disconnect);
		}
	};
	return Object.assign(
		(req: IncomingMessage, res: ServerResponse, next?: () => void) =>
			handle(req, res, { next }),
		{ handle },
	);
}
