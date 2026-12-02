import { describe, expect, it } from 'vitest';
import { isLoopbackOrigin, parseOriginEnv } from './origins.js';

describe('origin helpers', () => {
	it('recognizes loopback HTTP/HTTPS origins strictly', () => {
		expect(isLoopbackOrigin('http://localhost:5173')).toBe(true);
		expect(isLoopbackOrigin('https://127.0.0.1:4000')).toBe(true);
		expect(isLoopbackOrigin('http://[::1]:3000')).toBe(true);
		expect(isLoopbackOrigin('http://localhost:5173/path')).toBe(false);
		expect(isLoopbackOrigin('https://evil.example.com')).toBe(false);
		expect(isLoopbackOrigin('not a url')).toBe(false);
	});

	it('parses valid origin env vars and rejects invalid paths/queries/protocols', () => {
		expect(parseOriginEnv(undefined)).toBeNull();
		expect(parseOriginEnv('   ')).toBeNull();
		expect(parseOriginEnv('https://proxy.example.com')?.origin).toBe(
			'https://proxy.example.com',
		);
		expect(() =>
			parseOriginEnv('https://proxy.example.com/subpath', 'PROXY_ORIGIN'),
		).toThrow('PROXY_ORIGIN must be an HTTP or HTTPS origin');
		expect(() =>
			parseOriginEnv('ws://proxy.example.com', 'PROXY_ORIGIN'),
		).toThrow('PROXY_ORIGIN must be an HTTP or HTTPS origin');
	});
});
