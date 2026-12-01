import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
	type AppVersionInfo,
	type AppVersionInput,
	BAME_APP_VERSION_GLOBAL,
	type BameNodeHandlerOptions,
	createBameNodeHandler,
	normalizeAppVersion,
	resolveAppVersion,
} from '@bame/server-node';

export interface BameFetchHandler {
	fetch(request: Request): Response | Promise<Response>;
}

export interface BameVitePluginOptions extends BameNodeHandlerOptions {
	/** Server module path exporting the handler factory. Default: `'/src/server/handler.ts'`. */
	entry?: string;
	/** Exported factory name returning `{ fetch }`. Default: `'buildBameHandler'`. */
	exportName?: string;
	/** Deduplicated packages passed to Vite's preview `runnerImport`. */
	dedupe?: string[];
	/**
	 * Build/app version injected via Vite `define` (`globalThis.__BAME_APP_VERSION__`)
	 * and exposed by the dev/preview handler. Defaults to `resolveAppVersion()`.
	 * Set to `false` to disable automatic version tracking.
	 */
	appVersion?: AppVersionInput | false;
}

type ConnectMiddleware = (
	req: IncomingMessage,
	res: ServerResponse,
	next: () => void,
) => void;

interface ViteConfigLike {
	root?: string;
	define?: Record<string, unknown>;
}

interface ViteDevServerLike {
	config?: { root?: string };
	middlewares: { use(fn: ConnectMiddleware): unknown };
	ssrLoadModule(url: string): Promise<Record<string, unknown>>;
}

interface VitePreviewServerLike {
	config: { root: string };
	middlewares: { use(fn: ConnectMiddleware): unknown };
}

function resolveFactory(
	mod: Record<string, unknown>,
	exportName: string,
	entry: string,
): () => BameFetchHandler {
	const factory = mod[exportName];
	if (typeof factory !== 'function') {
		throw new Error(
			`Expected "${entry}" to export a function named "${exportName}"`,
		);
	}
	return factory as () => BameFetchHandler;
}

function injectGlobalVersion(version: AppVersionInfo | null): void {
	if (!version) return;
	(globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL] = version;
}

function withVersionHeader(
	response: Response,
	version: AppVersionInfo | null,
): Response {
	if (!version || response.headers.has('X-Bame-Version')) {
		return response;
	}
	try {
		response.headers.set('X-Bame-Version', version.buildId);
		return response;
	} catch {
		const headers = new Headers(response.headers);
		headers.set('X-Bame-Version', version.buildId);
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers,
		});
	}
}

/**
 * Vite dev, build, and preview plugin mounting a Bame Fetch handler at `/api/bame`
 * (or `options.path`) via `createBameNodeHandler`, and automatically injecting
 * `globalThis.__BAME_APP_VERSION__` into client and SSR builds.
 */
export function bameVitePlugin(options: BameVitePluginOptions = {}) {
	const {
		entry = '/src/server/handler.ts',
		exportName = 'buildBameHandler',
		dedupe = ['react', 'react-dom', '@bame/core'],
		trustProxy = true,
		appVersion,
		...nodeOptions
	} = options;
	const handlerOptions: BameNodeHandlerOptions = {
		...nodeOptions,
		trustProxy,
	};

	let resolvedVersion: AppVersionInfo | null | undefined;
	const getVersion = (cwd?: string): AppVersionInfo | null => {
		if (resolvedVersion !== undefined) return resolvedVersion;
		if (appVersion === false) {
			resolvedVersion = null;
			return null;
		}
		resolvedVersion =
			appVersion !== undefined
				? normalizeAppVersion(appVersion)
				: resolveAppVersion({ cwd: cwd ?? process.cwd() });
		return resolvedVersion;
	};

	return {
		name: 'bame-api',
		config(userConfig?: ViteConfigLike) {
			const root = userConfig?.root
				? path.resolve(userConfig.root)
				: process.cwd();
			const version = getVersion(root);
			if (!version) return undefined;
			injectGlobalVersion(version);
			const defineKey = `globalThis.${BAME_APP_VERSION_GLOBAL}`;
			if (userConfig?.define && Object.hasOwn(userConfig.define, defineKey)) {
				return undefined;
			}
			return {
				define: {
					[defineKey]: JSON.stringify(version),
				},
			};
		},
		configureServer(server: ViteDevServerLike) {
			const version = getVersion(server.config?.root);
			injectGlobalVersion(version);
			server.middlewares.use(
				createBameNodeHandler(async (request) => {
					injectGlobalVersion(version);
					const mod = await server.ssrLoadModule(entry);
					const response = await resolveFactory(mod, exportName, entry)().fetch(
						request,
					);
					return withVersionHeader(response, version);
				}, handlerOptions),
			);
		},
		async configurePreviewServer(server: VitePreviewServerLike) {
			const version = getVersion(server.config.root);
			injectGlobalVersion(version);
			const vite = (await import('vite' as string)) as {
				runnerImport: <T>(
					id: string,
					opts: {
						root: string;
						configFile: false;
						resolve: { dedupe: string[] };
					},
				) => Promise<{ module: T }>;
			};
			const resolvedEntry = path.resolve(
				server.config.root,
				entry.replace(/^\/+/, ''),
			);
			const { module } = await vite.runnerImport<Record<string, unknown>>(
				resolvedEntry,
				{
					root: server.config.root,
					configFile: false,
					resolve: { dedupe },
				},
			);
			const handler = resolveFactory(module, exportName, entry)();
			server.middlewares.use(
				createBameNodeHandler(async (request) => {
					injectGlobalVersion(version);
					const response = await handler.fetch(request);
					return withVersionHeader(response, version);
				}, handlerOptions),
			);
		},
	};
}
