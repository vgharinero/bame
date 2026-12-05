// @vitest-environment happy-dom

import { createBame, defineGame } from '@bame/core';
import { describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import {
	provideBame,
	providePlayerNames,
	useAppVersion,
	useBotTurn,
	useClipboard,
	useEventTicker,
	useKeepAwake,
	useLeaderboard,
	useLobby,
	useLocalMatch,
	useLocalSession,
	useMatchesList,
	useMatchResult,
	useMoveAction,
	useNoticeQueue,
	useNotifications,
	usePassAndPlayGuard,
	usePlayerName,
	usePresence,
	useProfile,
	useProfiles,
	useResponseWindow,
	useScopedSelection,
	useSessionRoster,
	useStoredBoolean,
	useWakeLock,
} from './index';

const game = defineGame({
	name: 'vue-counter',
	players: 2,
	setup: () => ({ count: 0 }),
	moves: {
		inc: ({ state }) => {
			state.count += 1;
		},
	},
	endIf: ({ state, player }) =>
		state.count >= 2 ? { winner: player.id } : undefined,
});

/** Waits until `assertion` passes instead of sleeping a fixed time (no real-time races). */
function settle(assertion: () => void) {
	return vi.waitFor(async () => {
		await nextTick();
		assertion();
	});
}

describe('@bame/vue', () => {
	it('provides Bame runtime and drives useLocalMatch, useProfile, and useLobby in Vue 3', async () => {
		const bame = createBame({ games: [game] });
		let localApi!: ReturnType<typeof useLocalMatch<typeof game>>;
		let profileApi!: ReturnType<typeof useProfile>;
		let lobbyApi!: ReturnType<typeof useLobby>;

		const Child = defineComponent({
			setup() {
				localApi = useLocalMatch(game, {
					players: ['alice', 'bob'],
					autoSwitchSeat: true,
				});
				profileApi = useProfile();
				lobbyApi = useLobby(undefined, { pollIntervalMs: false });
				return () =>
					h(
						'div',
						{ 'data-count': localApi.state.value?.count ?? -1 },
						`${localApi.turn.value?.currentPlayerId ?? 'none'}:${localApi.status.value ?? 'none'}`,
					);
			},
		});

		const Root = defineComponent({
			setup() {
				provideBame({ bame, userId: 'alice', persist: false });
				return () => h(Child);
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(Root);
		app.mount(container);

		try {
			await settle(() => expect(container.textContent).toBe('alice:active'));
			expect(profileApi.profile.value?.id).toBe('alice');
			expect(localApi.canMove('inc')).toBe(true);

			await localApi.moves.inc();
			await settle(() => expect(container.textContent).toBe('bob:active'));

			await localApi.moves.inc();
			await settle(() => expect(container.textContent).toBe('bob:finished'));
			expect(localApi.result.value).toEqual({ winner: 'bob' });

			const created = await lobbyApi.create({
				game: 'vue-counter',
				isPrivate: true,
			});
			expect(created.code).toHaveLength(6);
			expect(lobbyApi.isHost.value).toBe(true);
		} finally {
			app.unmount();
			container.remove();
		}
	});

	it('exposes full @bame/react feature parity across domain composables', async () => {
		const bame = createBame({ games: [game] });
		await bame.profiles.update('alice', { displayName: 'Alice' });
		await bame.profiles.update('bot-1', { displayName: 'Bot' });

		let actionApi!: ReturnType<typeof useMoveAction>;
		let listApi!: ReturnType<typeof useMatchesList>;
		let leaderboardApi!: ReturnType<typeof useLeaderboard>;
		let profilesApi!: ReturnType<typeof useProfiles>;
		let presenceApi!: ReturnType<typeof usePresence>;
		let notificationsApi!: ReturnType<typeof useNotifications>;
		let versionApi!: ReturnType<typeof useAppVersion>;
		let noticeApi!: ReturnType<typeof useNoticeQueue<string>>;
		let tickerApi!: ReturnType<typeof useEventTicker<{ id: string }>>;
		let rosterApi!: ReturnType<typeof useSessionRoster>;
		let localSessionApi!: ReturnType<typeof useLocalSession>;
		let windowApi!: ReturnType<typeof useResponseWindow>;
		let clipboardApi!: ReturnType<typeof useClipboard>;
		let storedBool!: ReturnType<typeof useStoredBoolean>;
		let keepAwakeApi!: ReturnType<typeof useKeepAwake>;
		let wakeLockApi!: ReturnType<typeof useWakeLock>;
		let selectionTuple!: ReturnType<typeof useScopedSelection<string>>;
		let resultSummary!: ReturnType<typeof useMatchResult>;
		let guardApi!: ReturnType<typeof usePassAndPlayGuard>;
		let resolveName!: ReturnType<typeof usePlayerName>;
		const botSteps: string[] = [];

		const Child = defineComponent({
			setup() {
				resolveName = usePlayerName();
				actionApi = useMoveAction('vue-move');
				listApi = useMatchesList();
				leaderboardApi = useLeaderboard();
				profilesApi = useProfiles(['alice', 'bot-1'], {
					pollIntervalMs: false,
				});
				presenceApi = usePresence('lobby:v1', {
					playerIds: ['alice', 'bot-1'],
				});
				notificationsApi = useNotifications();
				versionApi = useAppVersion({
					checkOnMount: false,
					checkOnFocus: false,
				});
				noticeApi = useNoticeQueue<string>();
				tickerApi = useEventTicker({
					entries: [{ id: 'ev-1' }],
					getSignature: (e) => e.id,
				});
				rosterApi = useSessionRoster([
					{ id: '1', username: 'alice', isAi: false },
					{ id: '2', username: 'bot-1', isAi: true, botProfile: 'easy' },
				]);
				localSessionApi = useLocalSession({
					initialSeats: [...rosterApi.value.seats],
					initialActiveSeat: 'alice',
				});
				useBotTurn({
					matchId: 'm-bot',
					state: { count: 0 },
					turn: {
						number: 1,
						currentPlayerId: 'bot-1',
						currentPlayerIndex: 1,
						movesMade: 0,
					},
					aiPlayers: rosterApi.value.aiPlayers,
					enabled: true,
					delayMs: 5,
					runStep: async ({ actor }) => {
						botSteps.push(actor);
					},
				});
				windowApi = useResponseWindow({
					key: 'resp-1',
					active: true,
					durationMs: 25,
				});
				clipboardApi = useClipboard();
				storedBool = useStoredBoolean('vue:testFlag', true);
				keepAwakeApi = useKeepAwake();
				wakeLockApi = useWakeLock(false);
				selectionTuple = useScopedSelection('s1', 'init');
				resultSummary = useMatchResult('finished', { winner: 'alice' });
				guardApi = usePassAndPlayGuard({ currentPlayerId: 'alice' });

				return () => h('div', resolveName('alice'));
			},
		});

		const Root = defineComponent({
			setup() {
				provideBame({
					bame,
					userId: 'alice',
					persist: false,
					appVersion: '1.2.3',
				});
				providePlayerNames({ alice: 'Alice Display' });
				return () => h(Child);
			},
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		const app = createApp(Root);
		app.mount(container);

		try {
			await settle(() => {
				expect(container.textContent).toBe('Alice Display');
				expect(leaderboardApi.profiles.value.length).toBeGreaterThanOrEqual(2);
				expect(profilesApi.value.alice?.displayName).toBe('Alice');
				expect(presenceApi.value.alice).toBe('online');
				expect(botSteps).toEqual(['bot-1']);
				expect(windowApi.expired.value).toBe(true);
			});
			expect(Array.isArray(listApi.matches.value)).toBe(true);
			expect(presenceApi.value['bot-1']).toBe('offline');
			expect(notificationsApi.notifications.value).toEqual([]);
			expect(versionApi.label.value).toBe('v1.2.3');
			noticeApi.push('Notice!');
			expect(noticeApi.current.value?.payload).toBe('Notice!');
			expect(tickerApi.items.value).toEqual([]);
			expect(localSessionApi.seats.value).toHaveLength(2);
			expect(await actionApi.run(async () => ({ ok: true }))).toBe(true);
			expect(storedBool[0].value).toBe(true);
			expect(typeof keepAwakeApi.enabled.value).toBe('boolean');
			expect(wakeLockApi.active.value).toBe(false);
			expect(typeof clipboardApi.copy).toBe('function');
			selectionTuple[1]('picked');
			expect(selectionTuple[0].value).toBe('picked');
			selectionTuple[2]();
			expect(selectionTuple[0].value).toBe('init');
			expect(resultSummary.value?.winner).toBe('alice');
			expect(guardApi.isHidden.value).toBe(false);
		} finally {
			app.unmount();
			container.remove();
		}
	});
});
