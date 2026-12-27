import {
	BameError,
	type BameRuntime,
	createBame,
	defineGame,
} from '@bame/core';
import { describe, expect, it, vi } from 'vitest';
import {
	clearStoredLobbyId,
	createLobbySessionStore,
	createLobbyStore,
	readStoredLobbyId,
	resumeLobby,
	writeStoredLobbyId,
} from './lobby.js';

const testGame = defineGame({
	name: 'vanilla-lobby-game',
	players: 2,
	setup: () => ({ count: 0 }),
	moves: {
		inc: ({ state }) => {
			state.count += 1;
		},
	},
});

describe('createLobbyStore', () => {
	it('creates, joins by code, toggles ready, starts, and resets uncontrolled lobby state', async () => {
		const bame = createBame({ games: [testGame] });
		const host = createLobbyStore(bame, {
			userId: 'host',
			pollIntervalMs: false,
		});
		const guest = createLobbyStore(bame, {
			userId: 'guest',
			pollIntervalMs: false,
		});

		try {
			const created = await host.create({ game: testGame, isPrivate: true });
			const code = created.code ?? '';
			expect(host.getSnapshot().isHost).toBe(true);
			expect(code).toHaveLength(6);

			await guest.joinByCode(code);
			expect(guest.getSnapshot().isHost).toBe(false);
			expect(host.getSnapshot().canStart).toBe(true);

			await guest.setReady(false);
			expect(host.getSnapshot().canStart).toBe(false);

			await guest.setReady(true);
			expect(host.getSnapshot().canStart).toBe(true);

			await host.updateConfig({ mode: 'creative' });
			expect(host.getSnapshot().lobby?.config).toEqual({ mode: 'creative' });

			const started = await host.start();
			expect(started?.id).toBeTruthy();
			expect(host.getSnapshot().matchId).toBeTruthy();

			host.reset();
			expect(host.getSnapshot().lobby).toBeNull();
			expect(host.getSnapshot().lobbyId).toBeNull();
		} finally {
			host.destroy();
			guest.destroy();
		}
	});
});

describe('stored lobby persistence & resumeLobby', () => {
	it('persists lobby IDs safely and resumes active memberships while clearing terminal errors', async () => {
		const backing = new Map<string, string>();
		const storage = () =>
			({
				getItem: (k: string) => backing.get(k) ?? null,
				setItem: (k: string, v: string) => void backing.set(k, v),
				removeItem: (k: string) => void backing.delete(k),
			}) as unknown as Storage;

		writeStoredLobbyId('lobby-1', 'custom:key', storage);
		expect(readStoredLobbyId('custom:key', storage)).toBe('lobby-1');
		clearStoredLobbyId('custom:key', storage);
		expect(readStoredLobbyId('custom:key', storage)).toBeNull();

		const get = vi
			.fn()
			.mockResolvedValueOnce({
				id: 'r1',
				status: 'started',
				members: [{ userId: 'host' }],
			})
			.mockResolvedValueOnce({
				id: 'r1',
				status: 'open',
				members: [{ userId: 'other' }],
			})
			.mockRejectedValueOnce(
				new BameError({ code: 'FORBIDDEN', message: 'no' }),
			)
			.mockRejectedValueOnce(
				new BameError({ code: 'TRANSPORT_ERROR', message: 'offline' }),
			);
		const api = { lobbies: { get } } as unknown as BameRuntime;

		expect(await resumeLobby(api, 'r1', 'host')).toMatchObject({ id: 'r1' });
		expect(await resumeLobby(api, 'r1', 'host')).toBeNull();
		expect(await resumeLobby(api, 'r1', 'host')).toBeNull();
		await expect(resumeLobby(api, 'r1', 'host')).rejects.toThrow('offline');
	});
});

describe('createLobbySessionStore', () => {
	it('manages screen transitions, rematch after forfeit, and kick notifications', async () => {
		const bame = createBame({ games: [testGame] });
		const created = await bame.lobbies.create({
			userId: 'host',
			game: testGame.name,
			isPrivate: true,
		});
		const code = created.code;
		if (!code) throw new Error('Expected lobby code');
		const joined = await bame.lobbies.joinByCode({
			userId: 'guest',
			code,
		});

		const hostClose = vi.fn();
		const hostSession = createLobbySessionStore(bame, joined, {
			userId: 'host',
			onClose: hostClose,
		});
		let guestSession: ReturnType<typeof createLobbySessionStore> | null = null;

		try {
			await hostSession.startMatch();
			expect(hostSession.getSnapshot().view.screen).toBe('game');

			hostSession.returnToLobby();
			expect(hostSession.getSnapshot().view.screen).toBe('lobby');

			const matchId = hostSession.getSnapshot().lobby.matchId;
			if (!matchId) throw new Error('Expected matchId');
			await bame.matches.forfeit({ userId: 'host', matchId });
			await hostSession.prepareRematch();
			expect(hostSession.getSnapshot().canStart).toBe(true);

			const guestClose = vi.fn();
			guestSession = createLobbySessionStore(
				bame,
				hostSession.getSnapshot().lobby,
				{
					userId: 'guest',
					onClose: guestClose,
				},
			);
			await Promise.resolve();
			await bame.lobbies.kick({
				userId: 'host',
				lobbyId: joined.id,
				targetUserId: 'guest',
			});
			expect(guestClose).toHaveBeenCalledWith('removed');
		} finally {
			hostSession.destroy();
			guestSession?.destroy();
		}
	});
});
