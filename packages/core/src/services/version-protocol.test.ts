import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineGame } from '../engine/define-game.js';
import { createBame } from './create-bame.js';
import {
	BAME_APP_VERSION_GLOBAL,
	createBameClient,
	createBameHandler,
} from './index.js';

const testGame = defineGame({
	name: 'version-test',
	players: 2,
	setup: () => ({ value: 0 }),
	moves: {
		bump: ({ state }) => {
			state.value += 1;
		},
	},
});

const savedGlobal = (globalThis as Record<string, unknown>)[
	BAME_APP_VERSION_GLOBAL
];
const savedBameEnv = process.env.BAME_APP_VERSION;
const savedNextEnv = process.env.NEXT_PUBLIC_BAME_VERSION;

afterEach(() => {
	if (savedGlobal === undefined) {
		delete (globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL];
	} else {
		(globalThis as Record<string, unknown>)[BAME_APP_VERSION_GLOBAL] =
			savedGlobal;
	}
	if (savedBameEnv === undefined) {
		delete process.env.BAME_APP_VERSION;
	} else {
		process.env.BAME_APP_VERSION = savedBameEnv;
	}
	if (savedNextEnv === undefined) {
		delete process.env.NEXT_PUBLIC_BAME_VERSION;
	} else {
		process.env.NEXT_PUBLIC_BAME_VERSION = savedNextEnv;
	}
});

describe('handler and client version protocol', () => {
	it('attaches X-Bame-Version, CORS expose header, and serves GET ?meta=version without storage or auth', async () => {
		const bame = createBame({ games: [testGame] });
		const storageGet = vi.spyOn(bame.storage, 'get');
		const getUserId = vi.fn(() => {
			throw new Error('auth should not run for version metadata');
		});

		const handler = createBameHandler(bame, {
			getUserId,
			allowedOrigins: ['https://app.example'],
			appVersion: '0.1.0+cd8f0c0',
		});

		const metaRes = await handler.GET(
			new Request('http://localhost/api/bame?meta=version', {
				headers: { Origin: 'https://app.example' },
			}),
		);
		expect(metaRes.status).toBe(200);
		expect(metaRes.headers.get('X-Bame-Version')).toBe('0.1.0+cd8f0c0');
		expect(metaRes.headers.get('Access-Control-Expose-Headers')).toBe(
			'X-Bame-Version',
		);
		expect(metaRes.headers.get('Cache-Control')).toBe('no-store');
		expect(await metaRes.json()).toEqual({
			buildId: '0.1.0+cd8f0c0',
			version: '0.1.0',
			commit: 'cd8f0c0',
			dirty: false,
			label: 'v0.1.0 (cd8f0c0)',
		});
		expect(storageGet).not.toHaveBeenCalled();
		expect(getUserId).not.toHaveBeenCalled();

		const rpcRes = await handler.POST(
			new Request('http://localhost/api/bame', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Origin: 'https://app.example',
				},
				body: JSON.stringify({
					service: 'lobbies',
					method: 'list',
					args: [],
				}),
			}),
		);
		expect(rpcRes.status).toBe(200);
		expect(rpcRes.headers.get('X-Bame-Version')).toBe('0.1.0+cd8f0c0');
		expect(rpcRes.headers.get('Access-Control-Expose-Headers')).toBe(
			'X-Bame-Version',
		);
	});

	it('falls back to env/global for server and client version resolution', async () => {
		process.env.BAME_APP_VERSION = '1.0.0+srv1111';
		process.env.NEXT_PUBLIC_BAME_VERSION = '1.0.0+cli0000';

		const handler = createBameHandler(createBame({ games: [testGame] }), {
			unsafeTrustClientIds: true,
		});
		const client = createBameClient({
			url: 'http://localhost/api/bame',
			fetch: (input, init) => handler.fetch(new Request(input, init)),
		});

		expect(client.getVersionState()).toEqual({
			appVersion: {
				version: '1.0.0',
				commit: 'cli0000',
				dirty: false,
				buildId: '1.0.0+cli0000',
				label: 'v1.0.0 (cli0000)',
			},
			serverVersion: null,
			updateAvailable: false,
		});

		const checked = await client.checkVersion();
		expect(checked.updateAvailable).toBe(true);
		expect(checked.serverVersion?.buildId).toBe('1.0.0+srv1111');
	});

	it('detects version mismatch on RPC responses without breaking requests and notifies subscribers', async () => {
		let serverBuild = '0.1.0+aaa1111';
		const bame = createBame({ games: [testGame] });

		const client = createBameClient({
			url: 'http://localhost/api/bame',
			appVersion: '0.1.0+aaa1111',
			fetch: async (input, init) => {
				const handler = createBameHandler(bame, {
					unsafeTrustClientIds: true,
					appVersion: serverBuild,
				});
				return handler.fetch(new Request(input, init));
			},
		});

		const updates: boolean[] = [];
		const unsub = client.subscribeVersion((state) => {
			updates.push(state.updateAvailable);
		});

		const initialLobbies = await client.lobbies.list();
		expect(initialLobbies).toEqual([]);
		expect(client.getVersionState().updateAvailable).toBe(false);
		expect(updates).toEqual([false]);

		// Simulate server rolling out a new build while client tab stays open
		serverBuild = '0.2.0+bbb2222';
		const scoped = client.withOptions({ requestTimeoutMs: 5000 });
		const lobbiesAfterDeploy = await scoped.lobbies.list();
		expect(lobbiesAfterDeploy).toEqual([]);
		expect(client.getVersionState()).toEqual({
			appVersion: {
				version: '0.1.0',
				commit: 'aaa1111',
				dirty: false,
				buildId: '0.1.0+aaa1111',
				label: 'v0.1.0 (aaa1111)',
			},
			serverVersion: {
				version: '0.2.0',
				commit: 'bbb2222',
				dirty: false,
				buildId: '0.2.0+bbb2222',
				label: 'v0.2.0 (bbb2222)',
			},
			updateAvailable: true,
		});
		expect(updates).toEqual([false, true]);
		unsub();
	});

	it('deduplicates concurrent checkVersion calls and swallows network errors', async () => {
		let calls = 0;
		const fetchSpy = vi.fn(async () => {
			calls += 1;
			await new Promise((resolve) => setTimeout(resolve, 10));
			return Response.json(
				{
					buildId: '0.2.0+new1234',
					version: '0.2.0',
					commit: 'new1234',
					label: 'v0.2.0 (new1234)',
				},
				{ headers: { 'X-Bame-Version': '0.2.0+new1234' } },
			);
		});

		const client = createBameClient({
			url: 'http://localhost/api/bame',
			appVersion: '0.1.0+old1234',
			fetch: fetchSpy,
		});

		const [a, b] = await Promise.all([
			client.checkVersion(),
			client.checkVersion(),
		]);
		expect(calls).toBe(1);
		expect(a.updateAvailable).toBe(true);
		expect(b.serverVersion?.buildId).toBe('0.2.0+new1234');

		const failingClient = createBameClient({
			url: 'http://localhost/api/bame',
			appVersion: '0.1.0+old1234',
			fetch: async () => {
				throw new Error('offline');
			},
		});
		const failedState = await failingClient.checkVersion();
		expect(failedState).toEqual({
			appVersion: {
				version: '0.1.0',
				commit: 'old1234',
				dirty: false,
				buildId: '0.1.0+old1234',
				label: 'v0.1.0 (old1234)',
			},
			serverVersion: null,
			updateAvailable: false,
		});
	});
});
