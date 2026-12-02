// @vitest-environment happy-dom

import { createBame, defineGame, invalid, type MoveContext } from '@bame/core';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	BameProvider,
	PlayerNamesProvider,
	resolveBotActor,
	useBotTurn,
	useClipboard,
	useLocalMatch,
	useLocalSession,
	useMatch,
	useMoveAction,
	usePlayerName,
	useSessionRoster,
	useStoredBoolean,
} from './index.js';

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
	return {
		container,
		rerender: (next: ReactNode) => act(async () => root.render(next)),
	};
}

afterEach(async () => {
	vi.useRealTimers();
	for (const cleanup of cleanups.splice(0)) await cleanup();
	localStorage.clear();
	sessionStorage.clear();
	vi.restoreAllMocks();
});

interface TurnGameState {
	ticks: number;
	waitingOn: string[];
}

const botGame = defineGame({
	name: 'tier1-bot-game',
	players: { min: 2, max: 3 },
	setup: (): TurnGameState => ({ ticks: 0, waitingOn: [] }),
	moves: {
		step: ({ state }: MoveContext<TurnGameState>) => {
			state.ticks += 1;
		},
		prompt: ({ state, waitFor }, targetId: string) => {
			state.waitingOn = [targetId];
			waitFor([targetId]);
		},
		reply: ({ state, player, waitFor }) => {
			if (!state.waitingOn.includes(player.id)) {
				return invalid('Not waiting on you');
			}
			state.waitingOn = [];
			waitFor(null);
		},
	},
});

describe('@bame/ui-react Tier 1 primitives', () => {
	it('resolveBotActor prioritizes waitingFor interrupts over currentPlayerId', () => {
		const ai = new Set(['bot-1', 'bot-2']);
		expect(
			resolveBotActor({ currentPlayerId: 'bot-1', waitingFor: ['human'] }, ai),
		).toBeUndefined();
		expect(
			resolveBotActor({ currentPlayerId: 'human', waitingFor: ['bot-2'] }, ai),
		).toBe('bot-2');
		expect(resolveBotActor({ currentPlayerId: 'bot-1' }, ai)).toBe('bot-1');
	});

	it('serializes bot turns with speedMultiplier and derives roster/session helpers', async () => {
		vi.useFakeTimers();
		const api = createBame({ games: [botGame] });
		let rosterSnapshot!: ReturnType<typeof useSessionRoster>;
		let sessionSnapshot!: ReturnType<
			typeof useLocalSession<{ id: string; username: string; isAi?: boolean }>
		>;
		const calls: string[] = [];
		let resolveFirst!: () => void;

		function Probe({ turnNumber }: { turnNumber: number }) {
			rosterSnapshot = useSessionRoster([
				{ id: 'h1', username: 'human', isAi: false, avatar: 2 },
				{ id: 'b1', username: 'bot-1', isAi: true, botProfile: 'aggressive' },
			]);
			sessionSnapshot = useLocalSession({
				initialSeats: [...rosterSnapshot.seats],
				initialActiveSeat: 'human',
				maxPlayers: 3,
			});
			useBotTurn({
				matchId: 'm1',
				state: { ticks: turnNumber },
				turn: {
					number: turnNumber,
					currentPlayerId: 'bot-1',
					currentPlayerIndex: 1,
					movesMade: 0,
				},
				aiPlayers: rosterSnapshot.aiPlayers,
				profiles: rosterSnapshot.botProfiles,
				enabled: true,
				delayMs: 100,
				speedMultiplier: 0.5,
				bame: api,
				runStep: async ({ actor, profile }) => {
					calls.push(`${actor}:${String(profile)}`);
					if (calls.length === 1) {
						await new Promise<void>((r) => {
							resolveFirst = r;
						});
					}
				},
			});
			return <span>{sessionSnapshot.screen}</span>;
		}

		const ui = await render(<Probe turnNumber={1} />);
		expect(rosterSnapshot.playerIds).toEqual(['human', 'bot-1']);
		expect(rosterSnapshot.humanIds).toEqual(['human']);
		expect(rosterSnapshot.avatars).toEqual({ human: 2, 'bot-1': undefined });
		expect(rosterSnapshot.botProfiles).toEqual({ 'bot-1': 'aggressive' });

		// Speed multiplier 0.5 * 100ms = 50ms
		await act(async () => {
			await vi.advanceTimersByTimeAsync(49);
		});
		expect(calls).toEqual([]);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(2);
		});
		expect(calls).toEqual(['bot-1:aggressive']);

		// Re-schedule on the same instance while first step is still in flight
		await ui.rerender(<Probe turnNumber={2} />);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(60);
		});
		expect(calls).toEqual(['bot-1:aggressive']);
		await act(async () => {
			resolveFirst();
			await Promise.resolve();
			await Promise.resolve();
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(calls.length).toBe(2);
	});

	it('prevents duplicate moves and tracks slowActing on useMatch + scope-guards useMoveAction', async () => {
		vi.useFakeTimers();
		const api = createBame({ games: [botGame] });
		const lobby = await api.lobbies.create({
			game: 'tier1-bot-game',
			userId: 'a',
		});
		await api.lobbies.join({ lobbyId: lobby.id, userId: 'b' });
		const started = await api.lobbies.start({ lobbyId: lobby.id, userId: 'a' });
		const matchId = started.id;

		let resolveMove!: (
			value: Awaited<ReturnType<typeof api.matches.move>>,
		) => void;
		const origMove = api.matches.move.bind(api.matches);
		vi.spyOn(api.matches, 'move').mockImplementation(() => {
			return new Promise((resolve) => {
				resolveMove = resolve;
			});
		});

		let matchHook!: ReturnType<typeof useMatch<typeof botGame>>;
		let actionHook!: ReturnType<typeof useMoveAction>;
		function Probe({ actionScope }: { actionScope: string }) {
			matchHook = useMatch(botGame, matchId, { slowActingMs: 200 });
			actionHook = useMoveAction(actionScope, { slowPendingMs: 200 });
			return <span>{matchHook.slowActing ? 'slow' : 'idle'}</span>;
		}
		const ui = await render(
			<BameProvider bame={api} userId="a">
				<Probe actionScope="s1" />
			</BameProvider>,
		);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(10);
		});
		expect(matchHook.state).toEqual({ ticks: 0, waitingOn: [] });

		let duplicateRes!: Awaited<ReturnType<typeof matchHook.moves.step>>;
		let firstPromise!: ReturnType<typeof matchHook.moves.step>;
		await act(async () => {
			firstPromise = matchHook.moves.step();
			duplicateRes = await matchHook.moves.step();
		});
		expect(duplicateRes).toEqual({
			ok: false,
			code: 'ACTION_IN_PROGRESS',
			error: 'Action already in progress',
		});
		expect(matchHook.acting).toBe(true);
		expect(matchHook.slowActing).toBe(false);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(200);
		});
		expect(matchHook.slowActing).toBe(true);

		await act(async () => {
			const realView = await origMove({ matchId, userId: 'a', move: 'step' });
			resolveMove(realView);
			await firstPromise;
		});
		expect(matchHook.acting).toBe(false);
		expect(matchHook.slowActing).toBe(false);
		expect(matchHook.state?.ticks).toBe(1);

		// Test useMoveAction drops stale completion when scope changes
		expect(ui.container.textContent).toBe('idle');
		let finishAction!: (val: { ok: true }) => void;
		let runResult!: Promise<boolean>;
		await act(async () => {
			runResult = actionHook.run(
				() =>
					new Promise<{ ok: true }>((resolve) => {
						finishAction = resolve;
					}),
			);
		});
		expect(actionHook.pending).toBe(true);
		const secondTry = await actionHook.run(async () => ({ ok: true }));
		expect(secondTry).toBe(false);
		await act(async () => {
			finishAction({ ok: true });
			expect(await runResult).toBe(true);
		});
	});

	it('rejects stale move callbacks saved before switching matches, forwards slowActingMs, and clears bot running on disable mid-flight', async () => {
		vi.useFakeTimers();
		const api = createBame({ games: [botGame] });
		const createMatchFor = async () => {
			const l = await api.lobbies.create({
				game: 'tier1-bot-game',
				userId: 'a',
			});
			await api.lobbies.join({ lobbyId: l.id, userId: 'b' });
			return (await api.lobbies.start({ lobbyId: l.id, userId: 'a' })).id;
		};
		const matchA = await createMatchFor();
		const matchB = await createMatchFor();

		let hook!: ReturnType<typeof useMatch<typeof botGame>>;
		function MatchProbe({ matchId }: { matchId: string }) {
			hook = useMatch(botGame, matchId, { slowActingMs: 100 });
			return null;
		}

		const ui = await render(
			<BameProvider bame={api} userId="a">
				<MatchProbe matchId={matchA} />
			</BameProvider>,
		);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(10);
		});
		expect(hook.state?.ticks).toBe(0);
		const savedStepFromA = hook.moves.step;

		await ui.rerender(
			<BameProvider bame={api} userId="a">
				<MatchProbe matchId={matchB} />
			</BameProvider>,
		);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(10);
		});

		let staleResult!: Awaited<ReturnType<typeof savedStepFromA>>;
		await act(async () => {
			staleResult = await savedStepFromA();
		});
		expect(staleResult).toEqual({
			ok: false,
			code: 'STALE_MATCH',
			error: 'Match or seat changed',
		});
		expect(hook.acting).toBe(false);
		expect(hook.slowActing).toBe(false);
		expect(
			(await api.matches.get<{ ticks: number }>(matchA, 'a'))?.state.ticks,
		).toBe(0);

		// Forward slowActingMs through useLocalMatch
		vi.spyOn(api.matches, 'move').mockImplementation(
			() => new Promise(() => {}),
		);
		let localHook!: ReturnType<typeof useLocalMatch<typeof botGame>>;
		function LocalProbe() {
			localHook = useLocalMatch(botGame, {
				players: ['a', 'b'],
				slowActingMs: 120,
			});
			return null;
		}
		await render(
			<BameProvider bame={api} userId="a">
				<LocalProbe />
			</BameProvider>,
		);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(20);
		});
		await act(async () => {
			void localHook.moves.step();
		});
		expect(localHook.acting).toBe(true);
		expect(localHook.slowActing).toBe(false);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(120);
		});
		expect(localHook.slowActing).toBe(true);

		// Bot running clears cleanly when disabled mid-flight and rejected later
		vi.restoreAllMocks();
		let botState!: ReturnType<typeof useBotTurn>;
		let settleBot!: () => void;
		let rejectNext = false;
		function BotProbe({ enabled }: { enabled: boolean }) {
			botState = useBotTurn({
				matchId: 'bot-m',
				state: { ticks: 1 },
				actor: 'bot-1',
				enabled,
				delayMs: 50,
				bame: api,
				runStep: async () =>
					new Promise<void>((resolve, reject) => {
						settleBot = () =>
							rejectNext ? reject(new Error('stale boom')) : resolve();
					}),
			});
			return null;
		}
		const botUi = await render(<BotProbe enabled />);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(60);
		});
		expect(botState.running).toBe(true);

		rejectNext = true;
		await botUi.rerender(<BotProbe enabled={false} />);
		await act(async () => {
			settleBot();
			await Promise.resolve();
		});
		expect(botState.running).toBe(false);
		expect(botState.error).toBeNull();
	});

	it('supports PlayerNamesProvider, useClipboard, and useStoredBoolean', async () => {
		vi.useFakeTimers();
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText },
		});

		let resolveName!: (id: string) => string;
		let clipboard!: ReturnType<typeof useClipboard>;
		let pref!: ReturnType<typeof useStoredBoolean>;

		function Probe() {
			resolveName = usePlayerName();
			clipboard = useClipboard({ resetMs: 500 });
			pref = useStoredBoolean('test:notify', true);
			return null;
		}
		await render(
			<PlayerNamesProvider names={{ p1: 'Alice' }}>
				<Probe />
			</PlayerNamesProvider>,
		);

		expect(resolveName('p1')).toBe('Alice');
		expect(resolveName('unknown')).toBe('unknown');

		await act(async () => {
			expect(await clipboard.copy('hello')).toBe(true);
		});
		expect(writeText).toHaveBeenCalledWith('hello');
		expect(clipboard.copied).toBe(true);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
		});
		expect(clipboard.copied).toBe(false);

		expect(pref[0]).toBe(true);
		await act(async () => {
			pref[1](false);
		});
		expect(pref[0]).toBe(false);
		expect(localStorage.getItem('test:notify')).toBe('off');
		await act(async () => {
			window.dispatchEvent(
				new StorageEvent('storage', {
					storageArea: localStorage,
					key: 'test:notify',
					newValue: 'on',
				}),
			);
		});
		expect(pref[0]).toBe(true);
	});
});
