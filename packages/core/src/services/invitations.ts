export interface InvitationReadOptions {
	/** Query parameter carrying the lobby code (default `'join'`). */
	joinParam?: string;
	/** Path prefix carrying the lobby code as a trailing segment (default `'/join/'`). */
	pathPrefix?: string;
}

export interface InvitationData {
	lobbyCode: string;
	/** All search params excluding the `joinParam` itself. */
	params: Record<string, string>;
}

export interface ParseLobbyCodeOptions extends InvitationReadOptions {
	/** Regex for validating standalone lobby codes (default `/^[A-Za-z0-9_-]{3,32}$/`). */
	codePattern?: RegExp;
}

export interface CreateInvitationUrlOptions {
	joinParam?: string;
	basePath?: string;
}

export interface StripInvitationOptions {
	/** Query parameter keys to remove (default `['join']`). */
	keys?: ReadonlyArray<string>;
	/** Path prefix matching `/join/<code>` (default `'/join/'`). */
	pathPrefix?: string;
	/** Path to replace a matched prefix route with (default `'/'`). */
	fallbackPath?: string;
}

const DEFAULT_JOIN_PARAM = 'join';
const DEFAULT_PATH_PREFIX = '/join/';
const DEFAULT_CODE_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePrefix(prefix: string): string {
	const withLeading = prefix.startsWith('/') ? prefix : `/${prefix}`;
	return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * Extract an invitation lobby code and remaining query parameters from a `URL`.
 * Supports both `?join=<code>` query parameters and `/join/<code>` path routes.
 * Returns `null` safely on malformed URI encoding. For repeated query params,
 * the first value wins (matching `URLSearchParams.get`).
 */
export function readInvitation(
	url: URL,
	options: InvitationReadOptions = {},
): InvitationData | null {
	const joinParam = options.joinParam ?? DEFAULT_JOIN_PARAM;
	const prefix = normalizePrefix(options.pathPrefix ?? DEFAULT_PATH_PREFIX);
	const pathRegex = new RegExp(`^${escapeRegex(prefix)}([^/]+)\\/?$`);
	const fromQuery = url.searchParams.get(joinParam);
	const fromPath = url.pathname.match(pathRegex)?.[1];
	let decodedPath = '';
	if (!fromQuery && fromPath) {
		try {
			decodedPath = decodeURIComponent(fromPath);
		} catch {
			return null;
		}
	}
	const lobbyCode = fromQuery || decodedPath;
	if (!lobbyCode) return null;

	const params: Record<string, string> = {};
	for (const [key, value] of url.searchParams.entries()) {
		if (key !== joinParam && !Object.hasOwn(params, key)) {
			params[key] = value;
		}
	}
	return { lobbyCode, params };
}

/**
 * Return a relative path+search+hash string with invitation parameters stripped,
 * leaving unrelated navigation parameters and hash intact.
 */
export function stripInvitationParams(
	url: URL,
	options: StripInvitationOptions = {},
): string {
	const next = new URL(url.toString());
	const keys = options.keys ?? [DEFAULT_JOIN_PARAM];
	for (const key of keys) {
		next.searchParams.delete(key);
	}
	const prefix = normalizePrefix(options.pathPrefix ?? DEFAULT_PATH_PREFIX);
	const pathRegex = new RegExp(`^${escapeRegex(prefix)}[^/]+\\/?$`);
	if (pathRegex.test(next.pathname)) {
		next.pathname = options.fallbackPath ?? '/';
	}
	return `${next.pathname}${next.search}${next.hash}`;
}

/**
 * Parse a raw user-entered lobby code or pasted invitation URL into a lobby code.
 */
export function parseLobbyCode(
	raw: string,
	options: ParseLobbyCodeOptions = {},
): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const joinParam = options.joinParam ?? DEFAULT_JOIN_PARAM;
	if (
		trimmed.startsWith('http://') ||
		trimmed.startsWith('https://') ||
		trimmed.startsWith('/') ||
		trimmed.includes(`${joinParam}=`)
	) {
		try {
			const url = new URL(trimmed, 'https://bame.local');
			return readInvitation(url, options)?.lobbyCode ?? null;
		} catch {
			return null;
		}
	}
	const pattern = options.codePattern ?? DEFAULT_CODE_PATTERN;
	return pattern.test(trimmed) ? trimmed : null;
}

/**
 * Build a shareable invitation URL carrying `lobbyCode` and optional metadata params.
 */
export function createInvitationUrl(
	origin: string,
	lobbyCode: string,
	extraParams: Readonly<Record<string, string | number | undefined>> = {},
	options: CreateInvitationUrlOptions = {},
): string {
	const url = new URL(options.basePath ?? '/', origin);
	url.searchParams.set(options.joinParam ?? DEFAULT_JOIN_PARAM, lobbyCode);
	for (const [key, value] of Object.entries(extraParams)) {
		if (value !== undefined) {
			url.searchParams.set(key, String(value));
		}
	}
	return url.toString();
}
