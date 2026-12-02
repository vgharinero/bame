/**
 * Return true when `origin` is an exact HTTP/HTTPS loopback origin
 * (`localhost`, `127.0.0.1`, or `[::1]`).
 */
export function isLoopbackOrigin(origin: string): boolean {
	try {
		const url = new URL(origin);
		return (
			url.origin === origin &&
			(url.protocol === 'http:' || url.protocol === 'https:') &&
			(url.hostname === 'localhost' ||
				url.hostname === '127.0.0.1' ||
				url.hostname === '[::1]')
		);
	} catch {
		return false;
	}
}

/**
 * Parse an optional environment variable configured as an exact HTTP/HTTPS
 * origin (no path, userinfo, query string, or hash). Returns `null` if blank.
 */
export function parseOriginEnv(
	value: string | undefined,
	envName = 'ORIGIN',
): URL | null {
	if (!value?.trim()) return null;
	try {
		const url = new URL(value.trim());
		if (
			(url.protocol === 'https:' || url.protocol === 'http:') &&
			url.pathname === '/' &&
			!url.username &&
			!url.password &&
			!url.search &&
			!url.hash
		) {
			return url;
		}
	} catch {
		// Fall through to unified error message below.
	}
	throw new Error(`${envName} must be an HTTP or HTTPS origin`);
}
