import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BAME_APP_VERSION_GLOBAL } from '@bame/server-node';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
	createBame,
	createBameHandler,
	defineGame,
} from '../../../core/src/index.js';
import { bameVitePlugin } from './index.js';

const servers: http.Server[] = [];
const tempDirs: string[] = [];
const savedGlobal = (globalThis as Record<string, unknown>)[
	BAME_APP_VERSION_GLOBAL
];

// CI and hosting platforms set these, and the version would then name their commit.
const COMMIT_VARIABLES = [
	'BAME_APP_VERSION',
	'APP_VERSION',
	'GITHUB_SHA',
	'VERCEL_GIT_COMMIT_SHA',
	'COMMIT_SHA',
];
beforeEach(() => {
	for (const name of COMMIT_VARIABLES) vi.stubEnv(name, undefined);
});

afterEach(async () => {
	vi.unstubAllEnvs();
	for (const server of servers.splice(0)) {
		const closed = new Promise<void>((resolve, reject) =>
			server.close((err) => (err ? reject(err) : resolve())),
		);
		server.closeAllConnections();
		await closed;
	}
	for (const dir of tempDirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true });
	}
	if (savedGlobal === undefined) {
		delete (globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL];
	} else {
		(globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL] =
			savedGlobal;
	}
});

it('mounts the SSR handler module on configureServer with trustProxy enabled by default', async () => {
	const middlewares: Array<
		(
			req: http.IncomingMessage,
			res: http.ServerResponse,
			next: () => void,
		) => void
	> = [];
	const buildBameHandler = vi.fn(() => ({
		fetch: async (request: Request) =>
			Response.json({ url: request.url, method: request.method }),
	}));
	const plugin = bameVitePlugin({ entry: '/src/custom/handler.ts' });
	plugin.configureServer({
		middlewares: { use: (fn) => middlewares.push(fn) },
		ssrLoadModule: async (id) => {
			expect(id).toBe('/src/custom/handler.ts');
			return { buildBameHandler };
		},
	});

	const server = http.createServer((req, res) => {
		middlewares[0](req, res, () => {
			res.writeHead(404);
			res.end();
		});
	});
	servers.push(server);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const port = (server.address() as import('node:net').AddressInfo).port;

	const res = await fetch(`http://127.0.0.1:${port}/api/bame`, {
		headers: {
			'x-forwarded-proto': 'https',
			'x-forwarded-host': 'proxy.example',
		},
	});
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({
		url: 'https://proxy.example/api/bame',
		method: 'GET',
	});
	expect(buildBameHandler).toHaveBeenCalledOnce();
});

it('injects resolved appVersion via Vite define and serves version header/endpoint in dev middleware', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bame-vite-test-'));
	tempDirs.push(dir);
	fs.writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({ name: 'vite-game', version: '0.7.2' }),
	);

	const plugin = bameVitePlugin();
	const viteConfig = plugin.config({ root: dir });
	expect(viteConfig).toBeDefined();
	const definedRaw = viteConfig?.define?.['globalThis.__BAME_APP_VERSION__'];
	expect(typeof definedRaw).toBe('string');
	const parsed = JSON.parse(definedRaw as string) as {
		version: string;
		buildId: string;
		label: string;
	};
	expect(parsed.version).toBe('0.7.2');
	expect(parsed.buildId).toBe('0.7.2');

	const game = defineGame({
		name: 'vite-test',
		players: 1,
		setup: () => ({ ok: true }),
		moves: {},
	});
	const middlewares: Array<
		(
			req: http.IncomingMessage,
			res: http.ServerResponse,
			next: () => void,
		) => void
	> = [];
	plugin.configureServer({
		config: { root: dir },
		middlewares: { use: (fn) => middlewares.push(fn) },
		ssrLoadModule: async () => ({
			buildBameHandler: () =>
				createBameHandler(createBame({ games: [game] }), {
					unsafeTrustClientIds: true,
				}),
		}),
	});

	const server = http.createServer((req, res) => {
		middlewares[0](req, res, () => {
			res.writeHead(404);
			res.end();
		});
	});
	servers.push(server);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const port = (server.address() as import('node:net').AddressInfo).port;

	const res = await fetch(`http://127.0.0.1:${port}/api/bame?meta=version`);
	expect(res.status).toBe(200);
	expect(res.headers.get('x-bame-version')).toBe('0.7.2');
	expect(res.headers.get('cache-control')).toBe('no-store');
	expect(await res.json()).toMatchObject({
		buildId: '0.7.2',
		version: '0.7.2',
		label: 'v0.7.2',
	});

	const disabledPlugin = bameVitePlugin({ appVersion: false });
	expect(disabledPlugin.config({ root: dir })).toBeUndefined();
});

it('statically inlines globalThis.__BAME_APP_VERSION__ into both client and SSR Vite production bundles', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bame-vite-build-'));
	tempDirs.push(dir);
	fs.writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({
			name: 'vite-build-game',
			version: '2.3.4',
			type: 'module',
		}),
	);
	const coreEntry = path.resolve(
		import.meta.dirname,
		'../../../core/src/index.ts',
	);
	fs.writeFileSync(
		path.join(dir, 'client-entry.ts'),
		`import { createBameClient } from ${JSON.stringify(coreEntry)};
export const client = createBameClient({ url: '/api/bame' });
export const version = client.getVersionState().appVersion;
`,
	);
	fs.writeFileSync(
		path.join(dir, 'ssr-entry.ts'),
		`import { createBame, createBameHandler, defineGame } from ${JSON.stringify(coreEntry)};
const game = defineGame({ name: 'ssr', players: 1, setup: () => ({}), moves: {} });
export const handler = createBameHandler(createBame({ games: [game] }), { unsafeTrustClientIds: true });
`,
	);

	const req = createRequire(import.meta.url);
	const viteReq = createRequire(req.resolve('vitest'));
	const vite = (await import(pathToFileURL(viteReq.resolve('vite')).href)) as {
		build: (config: Record<string, unknown>) => Promise<unknown>;
	};

	await vite.build({
		root: dir,
		logLevel: 'silent',
		plugins: [bameVitePlugin()],
		build: {
			outDir: path.join(dir, 'dist-client'),
			lib: {
				entry: path.join(dir, 'client-entry.ts'),
				formats: ['es'],
				fileName: 'client',
			},
		},
	});

	await vite.build({
		root: dir,
		logLevel: 'silent',
		plugins: [bameVitePlugin()],
		ssr: { noExternal: true },
		build: {
			outDir: path.join(dir, 'dist-ssr'),
			ssr: path.join(dir, 'ssr-entry.ts'),
			rollupOptions: {
				output: { entryFileNames: 'ssr.mjs' },
			},
		},
	});

	// Clear globalThis.__BAME_APP_VERSION__ so execution proves static inlining
	delete (globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL];

	const clientBundlePath = path.join(dir, 'dist-client/client.js');
	const clientCode = fs.readFileSync(clientBundlePath, 'utf8');
	expect(clientCode).not.toContain('__BAME_APP_VERSION__');
	expect(clientCode).toContain('"2.3.4"');

	const clientMod = (await import(
		`${pathToFileURL(clientBundlePath).href}?t=${Date.now()}`
	)) as { version: { buildId: string; version: string; label: string } | null };
	expect(clientMod.version).toMatchObject({
		version: '2.3.4',
		buildId: '2.3.4',
		label: 'v2.3.4',
	});

	const ssrBundlePath = path.join(dir, 'dist-ssr/ssr.mjs');
	const ssrCode = fs.readFileSync(ssrBundlePath, 'utf8');
	expect(ssrCode).not.toContain('__BAME_APP_VERSION__');
	expect(ssrCode).toContain('"2.3.4"');

	const ssrMod = (await import(
		`${pathToFileURL(ssrBundlePath).href}?t=${Date.now()}`
	)) as { handler: { GET: (req: Request) => Promise<Response> } };
	const metaRes = await ssrMod.handler.GET(
		new Request('http://localhost/api/bame?meta=version'),
	);
	expect(metaRes.headers.get('x-bame-version')).toBe('2.3.4');
	expect(await metaRes.json()).toMatchObject({
		buildId: '2.3.4',
		version: '2.3.4',
		label: 'v2.3.4',
	});
});
