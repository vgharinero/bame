// @vitest-environment happy-dom

import {
	createBame,
	defineGame,
	invalid,
	type MoveContext,
	type SetupContext,
} from '@bame/core';
import { act, type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BameProvider, useLobby, useLocalMatch, useMatch } from './hooks.js';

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
	vi.restoreAllMocks();
});

interface StepState {
	count: number;
	target: number;
	waitingOn: string[];
}

const stepGame = defineGame({
	name: 'hook-step-game',
	players: { min: 1, max: 3 },
	turn: { allowUndo: true },
	setup: ({
		config,
	}: SetupContext<{ target?: number } | undefined>): StepState => ({
		count: 0,
		target: config?.target ?? 5,
		waitingOn: [],
	}),
	moves: {
		add: ({ state }: MoveContext<StepState>, delta: number) => {
			if (!Number.isInteger(delta) || delta < 1) {
				return invalid('Delta must be >= 1');
			}
			state.count += delta;
		},
		askOther: ({ state, waitFor }, targetId: string) => {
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
	endIf: ({ state, player }) =>
		state.count >= state.target ? { winner: player.id } : undefined,
});

describe('useLocalMatch', () => {
	it('auto-starts singleplayer match with config and forwards moves/restart', async () => {
		const api = createBame({ games: [stepGame] });
		let hook!: ReturnType<typeof useLocalMatch<typeof stepGame>>;
		function Probe() {
			hook = useLocalMatch(stepGame, { config: { target: 2 } });
			return <span>{hook.state?.count ?? 'loading'}</span>;
		}
		await render(
			<BameProvider bame={api} userId="solo">
				<Probe />
			</BameProvider>,
		);

		expect(hook.matchId).toBeTruthy();
		expect(hook.state).toEqual({ count: 0, target: 2, waitingOn: [] });
		expect(hook.isMyTurn).toBe(true);

		await act(async () => {
			const res = await hook.moves.add(2);
			expect(res.ok).toBe(true);
		});
		expect(hook.status).toBe('finished');
		expect(hook.result).toEqual({ winner: 'solo' });

		const firstMatchId = hook.matchId;
		await act(async () => {
			await hook.restart();
		});
		expect(hook.matchId).not.toBe(firstMatchId);
		expect(hook.status).toBe('active');
		expect(hook.state?.count).toBe(0);
	});

	it('supports autoStart: false, deduplicates startMatch, and auto-switches seats on move/undo', async () => {
		const api = createBame({ games: [stepGame] });
		const createSpy = vi.spyOn(api.lobbies, 'create');
		let hook!: ReturnType<typeof useLocalMatch<typeof stepGame>>;
		let currentSeat = 'alice';
		function Probe() {
			hook = useLocalMatch(stepGame, {
				players: ['alice', 'bob'],
				autoStart: false,
				autoSwitchSeat: true,
			});
			return null;
		}
		let setSeatFn!: (seat: string) => void;
		function Host() {
			const [seat, setSeat] = useState('alice');
			currentSeat = seat;
			setSeatFn = setSeat;
			return (
				<BameProvider bame={api} userId={seat} onUserIdChange={setSeat}>
					<Probe />
				</BameProvider>
			);
		}
		await render(<Host />);
		expect(hook.matchId).toBeNull();
		expect(hook.starting).toBe(false);

		await act(async () => {
			const [a, b] = await Promise.all([hook.startMatch(), hook.startMatch()]);
			expect(a?.id).toBe(b?.id);
		});
		expect(createSpy).toHaveBeenCalledTimes(1);
		expect(currentSeat).toBe('alice');

		await act(async () => {
			await hook.moves.add(1);
		});
		expect(currentSeat).toBe('bob');

		// Switch back to the last mover to undo and verify state reverts
		await act(async () => setSeatFn('alice'));
		await act(async () => {
			await hook.undo();
		});
		expect(currentSeat).toBe('alice');
		expect(hook.state?.count).toBe(0);
	});
});

describe('useMatch', () => {
	it('evaluates canMove/checkMove, isWaitingForMe, forfeit, and CONFLICT recovery', async () => {
		const api = createBame({ games: [stepGame] });
		const lobby = await api.lobbies.create({
			userId: 'alice',
			game: stepGame.name,
		});
		await api.lobbies.join({ userId: 'bob', lobbyId: lobby.id });
		const started = await api.lobbies.start({
			userId: 'alice',
			lobbyId: lobby.id,
		});

		let aliceMatch!: ReturnType<typeof useMatch<typeof stepGame>>;
		let bobMatch!: ReturnType<typeof useMatch<typeof stepGame>>;
		function AliceProbe({ matchId }: { matchId: string | null }) {
			aliceMatch = useMatch(stepGame, matchId, { userId: 'alice' });
			return null;
		}
		function BobProbe({ matchId }: { matchId: string | null }) {
			bobMatch = useMatch(stepGame, matchId, { userId: 'bob' });
			return null;
		}
		await render(
			<BameProvider bame={api} userId="alice">
				<AliceProbe matchId={started.id} />
				<BobProbe matchId={started.id} />
			</BameProvider>,
		);

		expect(aliceMatch.isMyTurn).toBe(true);
		expect(aliceMatch.canMove('add', 1)).toBe(true);
		expect(aliceMatch.canMove('add', 0)).toBe(false);
		expect(bobMatch.canMove('add', 1)).toBe(false);
		expect(bobMatch.isWaitingForMe).toBe(false);

		await act(async () => {
			const res = await aliceMatch.moves.askOther('bob');
			expect(res.ok).toBe(true);
		});
		expect(bobMatch.isMyTurn).toBe(false);
		expect(bobMatch.isWaitingForMe).toBe(true);
		expect(bobMatch.canMove('reply')).toBe(true);

		// Simulate stale client version conflict recovery
		vi.spyOn(api.matches, 'move').mockResolvedValueOnce({
			ok: false,
			error: 'Stale version',
			code: 'CONFLICT',
		});
		await act(async () => {
			const conflictRes = await bobMatch.moves.reply();
			expect(conflictRes.ok).toBe(false);
		});
		expect(bobMatch.errorDetails?.code).toBe('CONFLICT');

		await act(async () => {
			const forfeitRes = await bobMatch.forfeit();
			expect(forfeitRes.ok).toBe(true);
		});
		expect(aliceMatch.status).toBe('finished');
		expect(aliceMatch.result).toEqual({
			winner: 'alice',
			reason: 'bob forfeited',
		});
	});

	it('isolates snapshots when switching matchId or setting matchId to null', async () => {
		const api = createBame({ games: [stepGame] });
		const l1 = await api.lobbies.create({
			userId: 'alice',
			game: stepGame.name,
		});
		const m1 = await api.lobbies.start({ userId: 'alice', lobbyId: l1.id });
		const l2 = await api.lobbies.create({
			userId: 'alice',
			game: stepGame.name,
		});
		const m2 = await api.lobbies.start({ userId: 'alice', lobbyId: l2.id });
		await api.matches.move({
			matchId: m2.id,
			userId: 'alice',
			move: 'add',
			args: [3],
		});

		let setId!: (next: string | null) => void;
		let hook!: ReturnType<typeof useMatch<typeof stepGame>>;
		function Harness() {
			const [id, setIdState] = useState<string | null>(m1.id);
			setId = setIdState;
			hook = useMatch(stepGame, id);
			return null;
		}
		await render(
			<BameProvider bame={api} userId="alice">
				<Harness />
			</BameProvider>,
		);
		expect(hook.state?.count).toBe(0);

		await act(async () => setId(null));
		expect(hook.state).toBeNull();
		expect(hook.connection).toBe('disconnected');

		await act(async () => setId(m2.id));
		expect(hook.state?.count).toBe(3);
	});
});

describe('useLobby', () => {
	it('creates, joins by code, toggles ready, starts, and resets uncontrolled lobby state', async () => {
		const api = createBame({ games: [stepGame] });
		let hostLobby!: ReturnType<typeof useLobby>;
		let guestLobby!: ReturnType<typeof useLobby>;
		function HostProbe() {
			hostLobby = useLobby();
			return null;
		}
		function GuestProbe() {
			guestLobby = useLobby();
			return null;
		}
		await render(
			<>
				<BameProvider bame={api} userId="host">
					<HostProbe />
				</BameProvider>
				<BameProvider bame={api} userId="guest">
					<GuestProbe />
				</BameProvider>
			</>,
		);

		let code = '';
		await act(async () => {
			const created = await hostLobby.create({
				game: stepGame,
				isPrivate: true,
			});
			code = created.code ?? '';
		});
		expect(hostLobby.isHost).toBe(true);
		expect(code).toBeTruthy();

		await act(async () => {
			await guestLobby.joinByCode(code);
		});
		expect(guestLobby.isHost).toBe(false);
		expect(hostLobby.canStart).toBe(true);

		await act(async () => {
			await guestLobby.setReady(false);
		});
		expect(hostLobby.canStart).toBe(false);

		await act(async () => {
			await guestLobby.setReady(true);
		});
		expect(hostLobby.canStart).toBe(true);

		await act(async () => {
			const match = await hostLobby.start();
			expect(match?.id).toBeTruthy();
		});
		expect(hostLobby.matchId).toBeTruthy();

		await act(async () => hostLobby.reset());
		expect(hostLobby.lobby).toBeNull();
		expect(hostLobby.lobbyId).toBeNull();
	});
});
