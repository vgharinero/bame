// @vitest-environment happy-dom

import { createBame, defineGame } from '@bame/core';
import { act, type ReactNode, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	BameProvider,
	PlayerNamesProvider,
	resolveMatchResult,
	useAppVersion,
	useBame,
	useBotTurn,
	useClipboard,
	useEventTicker,
	useKeepAwake,
	useLeaderboard,
	useLobby,
	useLocalMatch,
	useLocalSession,
	useMatch,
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
} from './index.js';

const game = defineGame({
	name: 'react-counter',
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

const cleanups: (() => Promise<void>)[] = [];

async function render(element: ReactNode) {
	(
		globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
	).IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement('div');
	document.body.appendChild(container);
	const root = createRoot(container);
	await act(async () => root.render(element));
	cleanups.push(async () => {
		await act(async () => root.unmount());
		container.remove();
	});
	return container;
}

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe('@bame/react', () => {
	it('enforces <BameProvider> controlled identity and drives useLocalMatch, useProfile, and useLobby', async () => {
		const bame = createBame({ games: [game] });
		let bameCtx!: ReturnType<typeof useBame>;
		let localApi!: ReturnType<typeof useLocalMatch<typeof game>>;
		let profileApi!: ReturnType<typeof useProfile>;
		let lobbyApi!: ReturnType<typeof useLobby>;

		function Child() {
			bameCtx = useBame();
			localApi = useLocalMatch(game, {
				players: ['alice', 'bob'],
				autoSwitchSeat: true,
			});
			profileApi = useProfile();
			lobbyApi = useLobby(undefined, { pollIntervalMs: false });
			return (
				<div data-count={localApi.state?.count ?? -1}>
					{`${localApi.turn?.currentPlayerId ?? 'none'}:${localApi.status ?? 'none'}`}
				</div>
			);
		}

		function ControlledRoot() {
			const [userId, setUserId] = useState('alice');
			return (
				<BameProvider
					bame={bame}
					userId={userId}
					onUserIdChange={setUserId}
					persist={false}
				>
					<Child />
				</BameProvider>
			);
		}

		const container = await render(<ControlledRoot />);
		expect(container.textContent).toBe('alice:active');
		expect(profileApi.profile?.id).toBe('alice');
		expect(localApi.canMove('inc')).toBe(true);

		await act(async () => {
			await localApi.moves.inc();
		});
		expect(container.textContent).toBe('bob:active');
		expect(bameCtx.userId).toBe('bob');
		expect((await bame.profiles.get('bob'))?.id).toBe('bob');

		await act(async () => {
			await localApi.moves.inc();
		});
		expect(container.textContent).toBe('bob:finished');
		expect(localApi.result).toEqual({ winner: 'bob' });

		await act(async () => {
			const created = await lobbyApi.create({
				game: 'react-counter',
				isPrivate: true,
			});
			expect(created.code).toHaveLength(6);
		});
		expect(lobbyApi.isHost).toBe(true);
	});

	it('isolates scope transitions and rejects stale moves closures across matchId switches and StrictMode', async () => {
		const bame = createBame({ games: [game] });
		const l1 = await bame.lobbies.create({ userId: 'alice', game: game.name });
		await bame.lobbies.join({ userId: 'bob', lobbyId: l1.id });
		const m1 = await bame.lobbies.start({ userId: 'alice', lobbyId: l1.id });
		const l2 = await bame.lobbies.create({ userId: 'alice', game: game.name });
		await bame.lobbies.join({ userId: 'bob', lobbyId: l2.id });
		const m2 = await bame.lobbies.start({ userId: 'alice', lobbyId: l2.id });

		let matchHook!: ReturnType<typeof useMatch<typeof game>>;
		let setMatchId!: (id: string) => void;
		let observedStateDuringSwitch = true;

		function Probe({ matchId }: { matchId: string }) {
			matchHook = useMatch(game, matchId);
			if (matchId === m2.id && matchHook.matchId === m1.id) {
				observedStateDuringSwitch =
					matchHook.state === null && matchHook.loading;
			}
			return <span>{matchHook.state?.count ?? 'loading'}</span>;
		}

		function App() {
			const [id, setId] = useState(m1.id);
			setMatchId = setId;
			return (
				<StrictMode>
					<BameProvider bame={bame} userId="alice" persist={false}>
						<Probe matchId={id} />
					</BameProvider>
				</StrictMode>
			);
		}

		await render(<App />);
		expect(matchHook.state).toEqual({ count: 0 });
		const staleInc = matchHook.moves.inc;

		await act(async () => {
			setMatchId(m2.id);
		});
		expect(observedStateDuringSwitch).toBe(true);
		expect(matchHook.matchId).toBe(m2.id);

		const staleResult = await act(async () => staleInc());
		expect(staleResult).toEqual({
			ok: false,
			code: 'STALE_MATCH',
			error: 'Match or seat changed',
		});
	});

	it('exposes full domain hook parity cleanly across React components', async () => {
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
		const botState = { count: 0 };
		const botTurn = {
			number: 1,
			currentPlayerId: 'bot-1',
			currentPlayerIndex: 1,
			movesMade: 0,
		};
		const tickerEntries = [{ id: 'ev-1' }];
		const seatDefs = [
			{ id: '1', username: 'alice', isAi: false },
			{ id: '2', username: 'bot-1', isAi: true, botProfile: 'easy' },
		];

		function Child({ turnPlayer }: { turnPlayer: string }) {
			resolveName = usePlayerName();
			actionApi = useMoveAction('react-move');
			listApi = useMatchesList();
			leaderboardApi = useLeaderboard();
			profilesApi = useProfiles(['alice', 'bot-1'], { pollIntervalMs: false });
			presenceApi = usePresence('lobby:r1', { playerIds: ['alice', 'bot-1'] });
			notificationsApi = useNotifications();
			versionApi = useAppVersion({ checkOnMount: false, checkOnFocus: false });
			noticeApi = useNoticeQueue<string>();
			tickerApi = useEventTicker({
				entries: tickerEntries,
				getSignature: (e) => e.id,
			});
			rosterApi = useSessionRoster(seatDefs);
			localSessionApi = useLocalSession({
				initialSeats: [...rosterApi.seats],
				initialActiveSeat: 'alice',
			});
			useBotTurn({
				matchId: 'm-bot',
				state: botState,
				turn: botTurn,
				aiPlayers: rosterApi.aiPlayers,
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
			storedBool = useStoredBoolean('react:testFlag', true);
			keepAwakeApi = useKeepAwake();
			wakeLockApi = useWakeLock(false);
			selectionTuple = useScopedSelection('s1', 'init');
			resultSummary = useMatchResult('finished', { winner: 'alice' });
			guardApi = usePassAndPlayGuard({ currentPlayerId: turnPlayer });
			return <div>{resolveName('alice')}</div>;
		}

		let setTurnPlayer!: (next: string) => void;
		function Root() {
			const [turnPlayer, setTurn] = useState('alice');
			setTurnPlayer = setTurn;
			return (
				<BameProvider
					bame={bame}
					userId="alice"
					persist={false}
					appVersion="1.2.3"
				>
					<PlayerNamesProvider names={{ alice: 'Alice Display' }}>
						<Child turnPlayer={turnPlayer} />
					</PlayerNamesProvider>
				</BameProvider>
			);
		}

		const container = await render(<Root />);
		// Wait for the async hooks (profiles, presence, bot step, response window)
		// instead of sleeping a fixed time.
		await vi.waitFor(async () => {
			await act(async () => {});
			expect(container.textContent).toBe('Alice Display');
			expect(leaderboardApi.profiles.length).toBeGreaterThanOrEqual(2);
			expect(profilesApi.alice?.displayName).toBe('Alice');
			expect(presenceApi.alice).toBe('online');
			expect(botSteps).toEqual(['bot-1']);
			expect(windowApi.expired).toBe(true);
		});
		expect(Array.isArray(listApi.matches)).toBe(true);
		expect(presenceApi['bot-1']).toBe('offline');
		expect(notificationsApi.notifications).toEqual([]);
		expect(versionApi.label).toBe('v1.2.3');
		await act(async () => noticeApi.push('Notice!'));
		expect(noticeApi.current?.payload).toBe('Notice!');
		expect(tickerApi.items).toEqual([]);
		expect(localSessionApi.seats).toHaveLength(2);
		expect(
			await act(async () => actionApi.run(async () => ({ ok: true }))),
		).toBe(true);
		expect(storedBool[0]).toBe(true);
		expect(typeof keepAwakeApi.enabled).toBe('boolean');
		expect(wakeLockApi.active).toBe(false);
		expect(typeof clipboardApi.copy).toBe('function');
		await act(async () => selectionTuple[1]('picked'));
		expect(selectionTuple[0]).toBe('picked');
		await act(async () => selectionTuple[2]());
		expect(selectionTuple[0]).toBe('init');
		expect(resultSummary).toEqual(
			resolveMatchResult('finished', { winner: 'alice' }),
		);
		expect(guardApi.isHidden).toBe(false);
		await act(async () => setTurnPlayer('bob'));
		expect(guardApi.isHidden).toBe(true);
		await act(async () => guardApi.reveal());
		expect(guardApi.isHidden).toBe(false);
	});
});
