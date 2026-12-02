import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

const HTTP2_FORBIDDEN_RESPONSE_HEADERS = new Set([
	'connection',
	'keep-alive',
	'proxy-connection',
	'transfer-encoding',
	'upgrade',
]);

function firstHeaderValue(
	value: string | string[] | undefined,
): string | undefined {
	const raw = Array.isArray(value) ? value[0] : value;
	const first = raw?.split(',')[0]?.trim();
	return first || undefined;
}

/** Resolve the full URL of an incoming Node HTTP request (optionally trusting proxy headers). */
export function resolveRequestUrl(
	req: IncomingMessage,
	trustProxy: boolean,
): URL {
	const encrypted = Boolean(
		(req.socket as { encrypted?: boolean } | null)?.encrypted,
	);
	const scheme = firstHeaderValue(req.headers[':scheme'])?.toLowerCase();
	let protocol =
		scheme === 'http' || scheme === 'https'
			? scheme
			: encrypted
				? 'https'
				: 'http';
	let host =
		firstHeaderValue(req.headers.host) ??
		firstHeaderValue(req.headers[':authority']) ??
		'localhost';
	if (trustProxy) {
		const forwardedProto = firstHeaderValue(
			req.headers['x-forwarded-proto'],
		)?.toLowerCase();
		if (forwardedProto === 'http' || forwardedProto === 'https') {
			protocol = forwardedProto;
		}
		const forwardedHost = firstHeaderValue(req.headers['x-forwarded-host']);
		if (forwardedHost) host = forwardedHost;
	}
	return new URL(req.url ?? '/', `${protocol}://${host}`);
}

/** Copy non-pseudo Node request headers into a standard Web `Headers` object. */
export function copyRequestHeaders(req: IncomingMessage): Headers {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) {
		if (name.startsWith(':')) continue;
		if (Array.isArray(value)) {
			for (const item of value) headers.append(name, item);
		} else if (value !== undefined) {
			headers.set(name, value);
		}
	}
	return headers;
}

/**
 * Stream a Web `Response` into a Node `ServerResponse`, honoring HTTP/2
 * header rules, `Set-Cookie`, backpressure, and `AbortSignal` cleanup.
 */
export async function writeWebResponse(
	req: IncomingMessage,
	res: ServerResponse,
	response: Response,
	signal: AbortSignal,
	onStreamError?: (error: unknown) => void,
): Promise<void> {
	res.statusCode = response.status;
	const isHttp2 = req.httpVersionMajor >= 2;
	response.headers.forEach((value, name) => {
		if (name === 'set-cookie') return;
		if (isHttp2 && HTTP2_FORBIDDEN_RESPONSE_HEADERS.has(name.toLowerCase())) {
			return;
		}
		res.setHeader(name, value);
	});
	const cookies = response.headers.getSetCookie?.() ?? [];
	if (cookies.length) res.setHeader('set-cookie', cookies);
	res.flushHeaders();
	if (!response.body) {
		res.end();
		return;
	}
	const source = Readable.fromWeb(
		response.body as NodeReadableStream<Uint8Array>,
	);
	source.once('error', (error) => {
		if (!signal.aborted) onStreamError?.(error);
	});
	await pipeline(source, res, { signal });
}
