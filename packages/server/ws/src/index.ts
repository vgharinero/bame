import type { IncomingMessage } from 'node:http';
import type { ErrorReporter } from '@bame/core';

export interface BameWsRequestFrame {
	type: 'request';
	id: string;
	method: string;
	url: string;
	headers?: Record<string, string>;
	body?: string;
}

export interface BameWsAbortFrame {
	type: 'abort';
	id: string;
}

export type BameWsClientFrame = BameWsRequestFrame | BameWsAbortFrame;

export type BameWsServerFrame =
	| {
			type: 'response';
			id: string;
			status: number;
			headers: Record<string, string>;
			body: string;
	  }
	| {
			type: 'stream-start';
			id: string;
			status: number;
			headers: Record<string, string>;
	  }
	| {
			type: 'stream-chunk';
			id: string;
			data: string;
	  }
	| {
			type: 'stream-end';
			id: string;
	  }
	| {
			type: 'stream-error';
			id: string;
			message: string;
	  };

export interface WebSocketLike {
	readyState: number;
	send(data: string): void;
	on?(event: string, listener: (...args: unknown[]) => void): unknown;
	off?(event: string, listener: (...args: unknown[]) => void): unknown;
	addEventListener?(
		event: string,
		listener: (event: { data?: unknown }) => void,
	): void;
	removeEventListener?(
		event: string,
		listener: (event: { data?: unknown }) => void,
	): void;
	close?(code?: number, reason?: string): void;
}

export interface WebSocketServerLike {
	on(
		event: 'connection',
		listener: (socket: WebSocketLike, request?: IncomingMessage) => void,
	): unknown;
}

export interface BameFetchLike {
	fetch(request: Request): Response | Promise<Response>;
}

export interface AttachBameWebSocketOptions {
	/** Origin base used to resolve relative frame URLs (default: `'http://bame.ws'`). */
	baseUrl?: string;
	/** Maximum allowed request body size in bytes (default: `65536`). */
	maxBodyBytes?: number;
	/** Optional upgrade-request header extractor (e.g. forwarding `cookie` / `authorization`). */
	getRequestHeaders?: (
		upgradeRequest?: IncomingMessage,
	) => Record<string, string> | Promise<Record<string, string>>;
	onError?: ErrorReporter;
}

function headersToRecord(headers: Headers): Record<string, string> {
	const out: Record<string, string> = {};
	headers.forEach((value, key) => {
		out[key] = value;
	});
	return out;
}

function sendFrame(socket: WebSocketLike, frame: BameWsServerFrame): void {
	if (socket.readyState !== 1) return;
	socket.send(JSON.stringify(frame));
}

function rawDataToString(data: unknown): string {
	if (typeof data === 'string') return data;
	if (Buffer.isBuffer(data)) return data.toString('utf8');
	if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
	if (Array.isArray(data)) {
		return Buffer.concat(
			data.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))),
		).toString('utf8');
	}
	return String(data ?? '');
}

/**
 * Attach a Bame Fetch handler (`createBameHandler(...)`) to any `ws`-compatible
 * `WebSocketServer`, multiplexing JSON RPCs and SSE streams over WebSocket frames.
 */
export function attachBameWebSocketServer(
	wss: WebSocketServerLike,
	handler: BameFetchLike | ((request: Request) => Response | Promise<Response>),
	options: AttachBameWebSocketOptions = {},
): void {
	const baseUrl = options.baseUrl ?? 'http://bame.ws';
	const maxBodyBytes = options.maxBodyBytes ?? 65536;
	const fetchFn =
		typeof handler === 'function'
			? handler
			: (request: Request) => handler.fetch(request);

	wss.on('connection', (socket, upgradeRequest) => {
		const activeRequests = new Map<string, AbortController>();

		const cleanupAll = () => {
			for (const controller of activeRequests.values()) {
				controller.abort();
			}
			activeRequests.clear();
		};

		const handleFrame = async (raw: unknown) => {
			let frame: BameWsClientFrame;
			try {
				frame = JSON.parse(rawDataToString(raw)) as BameWsClientFrame;
			} catch {
				return;
			}
			if (!frame || typeof frame !== 'object' || typeof frame.id !== 'string') {
				return;
			}

			if (frame.type === 'abort') {
				activeRequests.get(frame.id)?.abort();
				activeRequests.delete(frame.id);
				return;
			}

			if (frame.type !== 'request') return;

			if (
				typeof frame.body === 'string' &&
				Buffer.byteLength(frame.body, 'utf8') > maxBodyBytes
			) {
				sendFrame(socket, {
					type: 'response',
					id: frame.id,
					status: 413,
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						ok: false,
						error: 'Request body too large',
						code: 'BODY_TOO_LARGE',
					}),
				});
				return;
			}

			const abort = new AbortController();
			activeRequests.set(frame.id, abort);

			try {
				const inherited = options.getRequestHeaders
					? await options.getRequestHeaders(upgradeRequest)
					: {};
				const headers = new Headers(inherited);
				if (frame.headers) {
					for (const [k, v] of Object.entries(frame.headers)) {
						headers.set(k, v);
					}
				}
				const targetUrl = new URL(frame.url, baseUrl);
				const method = frame.method.toUpperCase();
				const webReq = new Request(targetUrl, {
					method,
					headers,
					body:
						method !== 'GET' && method !== 'HEAD' && frame.body !== undefined
							? frame.body
							: undefined,
					signal: abort.signal,
				});

				const response = await fetchFn(webReq);
				const responseHeaders = headersToRecord(response.headers);
				const contentType = response.headers.get('content-type') ?? '';

				if (contentType.includes('text/event-stream') && response.body) {
					sendFrame(socket, {
						type: 'stream-start',
						id: frame.id,
						status: response.status,
						headers: responseHeaders,
					});

					const reader = response.body.getReader();
					const decoder = new TextDecoder();
					try {
						while (!abort.signal.aborted) {
							const { done, value } = await reader.read();
							if (done) break;
							const text = decoder.decode(value, { stream: true });
							if (text) {
								sendFrame(socket, {
									type: 'stream-chunk',
									id: frame.id,
									data: text,
								});
							}
						}
						const tail = decoder.decode();
						if (tail && !abort.signal.aborted) {
							sendFrame(socket, {
								type: 'stream-chunk',
								id: frame.id,
								data: tail,
							});
						}
						sendFrame(socket, { type: 'stream-end', id: frame.id });
					} finally {
						await reader.cancel().catch(() => {});
					}
				} else {
					const body = await response.text();
					sendFrame(socket, {
						type: 'response',
						id: frame.id,
						status: response.status,
						headers: responseHeaders,
						body,
					});
				}
			} catch (error) {
				if (!abort.signal.aborted) {
					options.onError?.(error, { operation: 'ws-handler' });
					sendFrame(socket, {
						type: 'stream-error',
						id: frame.id,
						message:
							error instanceof Error
								? error.message
								: 'WebSocket request failed',
					});
				}
			} finally {
				activeRequests.delete(frame.id);
			}
		};

		if (typeof socket.on === 'function') {
			socket.on('message', (data) => {
				void handleFrame(data);
			});
			socket.on('close', cleanupAll);
			socket.on('error', cleanupAll);
		} else if (typeof socket.addEventListener === 'function') {
			socket.addEventListener('message', (evt) => {
				void handleFrame(evt.data);
			});
			socket.addEventListener('close', cleanupAll);
			socket.addEventListener('error', cleanupAll);
		}
	});
}

export interface BameWebSocketFetchOptions {
	/** WebSocket server URL (e.g. `'ws://localhost:4000/api/bame'`). */
	url: string;
	/** Optional `WebSocket` constructor (defaults to `globalThis.WebSocket`). */
	WebSocket?: new (
		url: string,
	) => WebSocketLike;
	/** Optional default headers attached to every proxied request frame. */
	headers?: Record<string, string>;
}

interface PendingExchange {
	resolve: (response: Response) => void;
	reject: (error: unknown) => void;
	streamController?: ReadableStreamDefaultController<Uint8Array>;
	signal?: AbortSignal;
	onAbort?: () => void;
}

/**
 * Create a standard `fetch` implementation backed by a single multiplexed
 * WebSocket connection for `createBameClient({ url, fetch })`.
 */
export function createBameWebSocketFetch(
	options: BameWebSocketFetchOptions,
): typeof globalThis.fetch {
	const WsCtor =
		options.WebSocket ??
		(globalThis.WebSocket as unknown as new (
			url: string,
		) => WebSocketLike);
	if (!WsCtor) {
		throw new Error(
			'No WebSocket constructor available; pass options.WebSocket in Node.js',
		);
	}

	let socket: WebSocketLike | null = null;
	let connecting: Promise<WebSocketLike> | null = null;
	let seq = 0;
	const pending = new Map<string, PendingExchange>();
	const encoder = new TextEncoder();

	const failAll = (reason: unknown) => {
		for (const [id, entry] of pending.entries()) {
			pending.delete(id);
			if (entry.signal && entry.onAbort) {
				entry.signal.removeEventListener('abort', entry.onAbort);
			}
			if (entry.streamController) {
				try {
					entry.streamController.error(reason);
				} catch {
					// Already closed.
				}
			} else {
				entry.reject(reason);
			}
		}
	};

	const handleServerFrame = (raw: unknown) => {
		let frame: BameWsServerFrame;
		try {
			frame = JSON.parse(rawDataToString(raw)) as BameWsServerFrame;
		} catch {
			return;
		}
		const entry = pending.get(frame.id);
		if (!entry) return;

		if (frame.type === 'response') {
			pending.delete(frame.id);
			if (entry.signal && entry.onAbort) {
				entry.signal.removeEventListener('abort', entry.onAbort);
			}
			entry.resolve(
				new Response(frame.body, {
					status: frame.status,
					headers: frame.headers,
				}),
			);
			return;
		}

		if (frame.type === 'stream-start') {
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					entry.streamController = controller;
				},
				cancel() {
					pending.delete(frame.id);
					if (socket && socket.readyState === 1) {
						socket.send(JSON.stringify({ type: 'abort', id: frame.id }));
					}
				},
			});
			entry.resolve(
				new Response(stream, {
					status: frame.status,
					headers: frame.headers,
				}),
			);
			return;
		}

		if (frame.type === 'stream-chunk') {
			entry.streamController?.enqueue(encoder.encode(frame.data));
			return;
		}

		if (frame.type === 'stream-end') {
			pending.delete(frame.id);
			if (entry.signal && entry.onAbort) {
				entry.signal.removeEventListener('abort', entry.onAbort);
			}
			try {
				entry.streamController?.close();
			} catch {
				// Ignore double-close.
			}
			return;
		}

		if (frame.type === 'stream-error') {
			pending.delete(frame.id);
			if (entry.signal && entry.onAbort) {
				entry.signal.removeEventListener('abort', entry.onAbort);
			}
			const err = new Error(frame.message);
			if (entry.streamController) {
				try {
					entry.streamController.error(err);
				} catch {
					// Already closed.
				}
			} else {
				entry.reject(err);
			}
		}
	};

	const ensureSocket = (): Promise<WebSocketLike> => {
		if (socket && socket.readyState === 1) return Promise.resolve(socket);
		if (connecting) return connecting;

		connecting = new Promise<WebSocketLike>((resolve, reject) => {
			const ws = new WsCtor(options.url);
			let settled = false;

			const onOpen = () => {
				settled = true;
				socket = ws;
				connecting = null;
				resolve(ws);
			};
			const onCloseOrError = (err?: unknown) => {
				const failure =
					err instanceof Error ? err : new Error('WebSocket connection closed');
				if (!settled) {
					settled = true;
					connecting = null;
					reject(failure);
				}
				if (socket === ws) {
					socket = null;
				}
				failAll(failure);
			};

			if (typeof ws.on === 'function') {
				ws.on('open', onOpen);
				ws.on('message', (data) => handleServerFrame(data));
				ws.on('close', () => onCloseOrError());
				ws.on('error', (err) => onCloseOrError(err));
			} else if (typeof ws.addEventListener === 'function') {
				ws.addEventListener('open', onOpen);
				ws.addEventListener('message', (evt) => handleServerFrame(evt.data));
				ws.addEventListener('close', () => onCloseOrError());
				ws.addEventListener('error', (err) => onCloseOrError(err));
			}
		});

		return connecting;
	};

	return (async (
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> => {
		const req = input instanceof Request ? input : new Request(input, init);
		const signal = init?.signal ?? req.signal;
		if (signal?.aborted) {
			throw new DOMException('The operation was aborted.', 'AbortError');
		}

		const ws = await ensureSocket();
		const id = `ws-${++seq}`;
		const headers: Record<string, string> = { ...(options.headers ?? {}) };
		req.headers.forEach((value, key) => {
			headers[key] = value;
		});
		const body =
			req.method !== 'GET' && req.method !== 'HEAD'
				? await req.text()
				: undefined;

		return new Promise<Response>((resolve, reject) => {
			const entry: PendingExchange = {
				resolve,
				reject,
				signal,
			};

			if (signal) {
				const onAbort = () => {
					pending.delete(id);
					if (ws.readyState === 1) {
						ws.send(JSON.stringify({ type: 'abort', id }));
					}
					const abortErr = new DOMException(
						'The operation was aborted.',
						'AbortError',
					);
					if (entry.streamController) {
						try {
							entry.streamController.error(abortErr);
						} catch {
							// Already closed.
						}
					} else {
						reject(abortErr);
					}
				};
				entry.onAbort = onAbort;
				signal.addEventListener('abort', onAbort, { once: true });
			}

			pending.set(id, entry);
			const parsed = new URL(req.url, 'http://bame.ws');
			const frame: BameWsRequestFrame = {
				type: 'request',
				id,
				method: req.method,
				url: `${parsed.pathname}${parsed.search}`,
				headers,
				...(body !== undefined ? { body } : {}),
			};
			ws.send(JSON.stringify(frame));
		});
	}) as typeof globalThis.fetch;
}
