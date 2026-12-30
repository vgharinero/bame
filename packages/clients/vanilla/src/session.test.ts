import { createBame, defineGame } from '@bame/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createBotTurnController,
	createLocalSessionStore,
	createPassAndPlayStore,
	createResponseWindowStore,
	deriveSessionRoster,
	resolveBotActor,
} from './session.js';

const testGame = defineGame({
	name: 'vanilla-session-game',
	players: 2,
	setup: () => ({ ticks: 0 }),
	moves: {
		step: ({ state }) => {
			state.ticks += 1;
		},
	},
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('session helpers & stores', () => {
	it('prioritizes waitingFor interrupts in resolveBotActor and derives session roster', () => {
		const ai = new Set(['bot-1', 'bot-2']);
		expect(
			resolveBotActor({ currentPlayerId: 'bot-1', waitingFor: ['human'] }, ai),
		).toBeUndefined();
		expect(
			resolveBotActor({ currentPlayerId: 'human', waitingFor: ['bot-2'] }, ai),
		).toBe('bot-2');
		expect(resolveBotActor({ currentPlayerId: 'bot-1' }, ai)).toBe('bot-1');
		// Seats that changed hands: bot-1 took over the human's, a guest took over bot-2's.
		const players = [
			{ id: 'human', index: 0, userId: 'bot-1' },
			{ id: 'bot-2', index: 1, userId: 'guest' },
		];
		expect(resolveBotActor({ currentPlayerId: 'human' }, ai, players)).toBe(
			'bot-1',
		);
		expect(
			resolveBotActor({ currentPlayerId: 'bot-2' }, ai, players),
		).toBeUndefined();

		const roster = deriveSessionRoster([
			{ id: 'h1', username: 'human', isAi: false, avatar: 2 },
			{ id: 'b1', username: 'bot-1', isAi: true, botProfile: 'aggressive' },
		]);
		expect(roster.playerIds).toEqual(['human', 'bot-1']);
		expect(roster.humanIds).toEqual(['human']);
		expect(roster.avatars).toEqual({ human: 2, 'bot-1': undefined });
		expect(roster.botProfiles).toEqual({ 'bot-1': 'aggressive' });

		const session = createLocalSessionStore({
			initialSeats: [...roster.seats],
			initialActiveSeat: 'human',
			maxPlayers: 3,
		});
		session.addSeat((cur) => ({
			id: `s-${cur.length + 1}`,
			username: 'guest',
		}));
		expect(session.getSnapshot().seats).toHaveLength(3);
		session.startGame();
		expect(session.getSnapshot().screen).toBe('game');
		session.leaveToLobby();
		expect(session.getSnapshot().screen).toBe('lobby');
		session.destroy();
	});

	it('serializes bot turns with speedMultiplier and clears running cleanly when disabled mid-flight', async () => {
		vi.useFakeTimers();
		const bame = createBame({ games: [testGame] });
		const roster = deriveSessionRoster([
			{ id: 'h1', username: 'human', isAi: false },
			{ id: 'b1', username: 'bot-1', isAi: true, botProfile: 'aggressive' },
		]);

		const calls: string[] = [];
		let resolveFirst!: () => void;

		const bot = createBotTurnController({
			matchId: 'm1',
			state: { ticks: 1 },
			turn: {
				number: 1,
				currentPlayerId: 'bot-1',
				currentPlayerIndex: 1,
				movesMade: 0,
			},
			aiPlayers: roster.aiPlayers,
			profiles: roster.botProfiles,
			enabled: true,
			delayMs: 100,
			speedMultiplier: 0.5,
			bame,
			runStep: async ({ actor, profile }) => {
				calls.push(`${actor}:${String(profile)}`);
				if (calls.length === 1) {
					await new Promise<void>((r) => {
						resolveFirst = r;
					});
				}
			},
		});

		try {
			await vi.advanceTimersByTimeAsync(49);
			expect(calls).toEqual([]);
			await vi.advanceTimersByTimeAsync(2);
			expect(calls).toEqual(['bot-1:aggressive']);

			bot.update({
				matchId: 'm1',
				state: { ticks: 2 },
				turn: {
					number: 2,
					currentPlayerId: 'bot-1',
					currentPlayerIndex: 1,
					movesMade: 0,
				},
				aiPlayers: roster.aiPlayers,
				profiles: roster.botProfiles,
				enabled: true,
				delayMs: 100,
				speedMultiplier: 0.5,
				bame,
				runStep: async ({ actor, profile }) => {
					calls.push(`${actor}:${String(profile)}`);
				},
			});
			await vi.advanceTimersByTimeAsync(60);
			expect(calls).toEqual(['bot-1:aggressive']);

			resolveFirst();
			await Promise.resolve();
			await Promise.resolve();
			await vi.advanceTimersByTimeAsync(0);
			expect(calls).toHaveLength(2);
		} finally {
			bot.destroy();
		}

		// Disable mid-flight suppresses error and clears running
		let settleBot!: () => void;
		const bot2 = createBotTurnController({
			matchId: 'm2',
			state: { ticks: 1 },
			actor: 'bot-1',
			enabled: true,
			delayMs: 50,
			bame,
			runStep: () =>
				new Promise<void>((_resolve, reject) => {
					settleBot = () => reject(new Error('stale boom'));
				}),
		});
		try {
			await vi.advanceTimersByTimeAsync(60);
			expect(bot2.getSnapshot().running).toBe(true);
			bot2.update({
				matchId: 'm2',
				state: { ticks: 1 },
				actor: 'bot-1',
				enabled: false,
				delayMs: 50,
				bame,
				runStep: async () => {},
			});
			settleBot();
			await Promise.resolve();
			expect(bot2.getSnapshot().running).toBe(false);
			expect(bot2.getSnapshot().error).toBeNull();
		} finally {
			bot2.destroy();
		}
	});

	it('reschedules when resetKey changes and passes it to runStep', async () => {
		vi.useFakeTimers();
		const bame = createBame({ games: [testGame] });
		const seen: unknown[] = [];
		const options = {
			matchId: 'm1',
			state: { ticks: 1 },
			actor: 'bot-1',
			enabled: true,
			delayMs: 10,
			bame,
			runStep: async ({ resetKey }: { resetKey: unknown }) => {
				seen.push(resetKey);
			},
		};
		const bot = createBotTurnController(options);
		try {
			await vi.advanceTimersByTimeAsync(10);
			expect(seen).toEqual([undefined]);
			// Same options: nothing to do.
			bot.update({ ...options });
			await vi.advanceTimersByTimeAsync(10);
			expect(seen).toEqual([undefined]);
			// The match was replaced in place: the step runs again with the new key.
			bot.update({ ...options, resetKey: 1 });
			await vi.advanceTimersByTimeAsync(10);
			expect(seen).toEqual([undefined, 1]);
		} finally {
			bot.destroy();
		}
	});

	it('manages response windows with manual arming and timeout callbacks', async () => {
		vi.useFakeTimers();
		const timedOut: string[] = [];
		const win = createResponseWindowStore({
			key: 'offer-1',
			active: true,
			durationMs: 1000,
			autoStart: false,
			onTimeout: (k) => timedOut.push(k),
		});

		try {
			expect(win.getSnapshot().ready).toBe(false);
			expect(win.getSnapshot().deadline).toBeUndefined();

			win.arm('offer-1');
			expect(win.getSnapshot().ready).toBe(true);
			expect(win.getSnapshot().expired).toBe(false);

			await vi.advanceTimersByTimeAsync(1000);
			expect(win.getSnapshot().expired).toBe(true);
			expect(timedOut).toEqual(['offer-1']);

			win.update({
				key: 'offer-2',
				active: false,
				durationMs: 1000,
				autoStart: true,
			});
			expect(win.getSnapshot().ready).toBe(true);
			expect(win.getSnapshot().deadline).toBeUndefined();
		} finally {
			win.destroy();
		}
	});

	it('expires a response window even when its timer fires a millisecond early', () => {
		vi.useFakeTimers({
			toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
		});
		let clock = 1000;
		vi.spyOn(Date, 'now').mockImplementation(() => clock);
		const onTimeout = vi.fn();
		const store = createResponseWindowStore({
			key: 'k',
			active: true,
			durationMs: 100,
			onTimeout,
		});
		// The timeout runs while the wall clock still reads 1ms before the deadline.
		clock = 1099;
		vi.advanceTimersByTime(100);
		expect(store.getSnapshot()).toMatchObject({
			expired: true,
			remainingMs: 0,
		});
		expect(onTimeout).toHaveBeenCalledWith('k');
		store.destroy();
	});

	it('gates pass-and-play turns until reveal()', () => {
		const guard = createPassAndPlayStore({ currentPlayerId: 'Alice' });
		expect(guard.getSnapshot()).toEqual({ isHidden: false, playerId: 'Alice' });

		guard.update({ currentPlayerId: 'Bob' });
		expect(guard.getSnapshot()).toEqual({ isHidden: true, playerId: 'Bob' });

		guard.reveal();
		expect(guard.getSnapshot()).toEqual({ isHidden: false, playerId: 'Bob' });

		guard.update({ currentPlayerId: 'Alice', enabled: false });
		expect(guard.getSnapshot()).toEqual({ isHidden: false, playerId: 'Alice' });
		guard.destroy();
	});
});
