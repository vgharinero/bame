import {
	type BameRuntime,
	createBame,
	createBameClient,
	createBameHandler,
	defineGame,
	invalid,
	type MatchView,
	type MoveContext,
	type SetupContext,
	startLobbyMatch,
} from '@bame/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createLocalMatchStore,
	createMatchesListStore,
	createMatchStore,
	createMoveActionStore,
	resolveMatchResult,
} from './match.js';

interface CounterState {
	count: number;
	target: number;
	waitingOn: string[];
}

const counterGame = defineGame({
	name: 'vanilla-match-counter',
	players: { min: 1, max: 2 },
	turn: { allowUndo: true },
	setup: ({
		config,
	}: SetupContext<{ target?: number } | undefined>): CounterState => ({
		count: 0,
		target: config?.target ?? 3,
		waitingOn: [],
	}),
	moves: {
		add: ({ state }: MoveContext<CounterState>, delta: number) => {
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
				return invalid('Not waiting for player');
			}
			state.waitingOn = [];
			waitFor([]);
		},
	},
	endIf: ({ state, player }) =>
		state.count >= state.target ? { winner: player.id } : undefined,
});

const timedGame = defineGame({
	name: 'vanilla-match-timed',
	players: 2,
	setup: () => ({ passes: 0 }),
	moves: {
		pass: ({ state }) => {
			state.passes += 1;
		},
	},
	turnTimeout: {
		ms: ({ state }) => (state.passes === 0 ? 40 : undefined),
		action: () => ({ move: 'pass' }),
	},
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function flush() {
	await Promise.resolve();
	await new Promise((r) => setTimeout(r, 10));
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('createLocalMatchStore', () => {
	it('auto-starts singleplayer match with config and forwards moves/restart', async () => {
		const bame = createBame({ games: [counterGame] });
		const store = createLocalMatchStore(bame, counterGame, {
			userId: 'solo',
			config: { target: 2 },
		});

		try {
			await flush();
			const initial = store.getSnapshot();
			expect(initial.matchId).toBeTruthy();
			expect(initial.state).toEqual({ count: 0, target: 2, waitingOn: [] });
			expect(initial.isMyTurn).toBe(true);

			const res = await store.moves.add(2);
			expect(res.ok).toBe(true);
			expect(store.getSnapshot().status).toBe('finished');
			expect(store.getSnapshot().result).toEqual({ winner: 'solo' });

			const firstMatchId = store.getSnapshot().matchId;
			await store.restart();
			await flush();
			expect(store.getSnapshot().matchId).not.toBe(firstMatchId);
			expect(store.getSnapshot().status).toBe('active');
			expect(store.getSnapshot().state?.count).toBe(0);
		} finally {
			store.destroy();
		}
	});

	it('starts every local match with the given seed', async () => {
		const bame = createBame({ games: [counterGame] });
		const startSpy = vi.spyOn(bame.lobbies, 'start');
		const store = createLocalMatchStore(bame, counterGame, {
			userId: 'alice',
			players: ['alice', 'bob'],
			autoStart: false,
			seed: 'fixed',
		});
		try {
			await store.startMatch();
			await store.restart();
			expect(startSpy).toHaveBeenCalledTimes(2);
			for (const [input] of startSpy.mock.calls)
				expect(input).toMatchObject({ seed: 'fixed' });
		} finally {
			store.destroy();
		}
	});

	it('supports autoStart: false, deduplicates startMatch, auto-switches seats, and forwards slowActingMs', async () => {
		vi.useFakeTimers();
		const bame = createBame({ games: [counterGame] });
		const createSpy = vi.spyOn(bame.lobbies, 'create');
		let currentSeat = 'alice';

		const store = createLocalMatchStore(bame, counterGame, {
			userId: currentSeat,
			players: ['alice', 'bob'],
			autoStart: false,
			autoSwitchSeat: true,
			slowActingMs: 120,
			onUserIdChange: (next) => {
				currentSeat = next;
			},
		});

		try {
			expect(store.getSnapshot().matchId).toBeNull();
			expect(store.getSnapshot().starting).toBe(false);

			const [a, b] = await Promise.all([
				store.startMatch(),
				store.startMatch(),
			]);
			expect(a?.id).toBe(b?.id);
			expect(createSpy).toHaveBeenCalledTimes(1);
			expect(currentSeat).toBe('alice');

			await store.moves.add(1);
			expect(currentSeat).toBe('bob');

			currentSeat = 'alice';
			store.setUserId('alice');
			await store.undo();
			expect(store.getSnapshot().userId).toBe('alice');
			expect(currentSeat).toBe('alice');
			expect(store.getSnapshot().state?.count).toBe(0);

			vi.spyOn(bame.matches, 'move').mockImplementation(
				() => new Promise(() => {}),
			);
			void store.moves.add(1);
			expect(store.getSnapshot().acting).toBe(true);
			expect(store.getSnapshot().slowActing).toBe(false);
			await vi.advanceTimersByTimeAsync(120);
			expect(store.getSnapshot().slowActing).toBe(true);
		} finally {
			store.destroy();
		}
	});
});

const cappedGame = defineGame({
	name: 'vanilla-match-capped',
	players: 2,
	setup: (_ctx: SetupContext<{ max: number }>) => ({ count: 0 }),
	moves: {
		add: (
			{ state, config }: MoveContext<{ count: number }, { max: number }>,
			amount: number,
		) => {
			if (amount > config.max) return invalid('Too many');
			state.count += amount;
		},
	},
});

describe('createMatchStore', () => {
	it('checks moves that read the match config, also after live updates', async () => {
		const bame = createBame({ games: [cappedGame] });
		const handler = createBameHandler(bame, { unsafeTrustClientIds: true });
		const client = createBameClient({
			url: 'http://localhost/api/bame',
			fetch: (input, init) => handler.fetch(new Request(input, init)),
		});
		const started = await startLobbyMatch(bame.lobbies, {
			game: cappedGame.name,
			players: ['alice', 'bob'],
			config: { max: 3 },
		});
		const open = (userId: string) =>
			createMatchStore(client, cappedGame, { matchId: started.id, userId });
		const alice = open('alice');
		const bob = open('bob');
		try {
			await vi.waitFor(() => expect(alice.canMove('add', 3)).toBe(true));
			expect(alice.canMove('add', 4)).toBe(false);
			await alice.moves.add(3);
			await vi.waitFor(() => expect(bob.canMove('add', 3)).toBe(true));
			expect(bob.canMove('add', 4)).toBe(false);
		} finally {
			alice.destroy();
			bob.destroy();
		}
	});

	it('evaluates canMove/checkMove, isWaitingForMe, forfeit, CONFLICT recovery, duplicate move guard, and slowActingMs', async () => {
		vi.useFakeTimers();
		const bame = createBame({ games: [counterGame] });
		const lobby = await bame.lobbies.create({
			userId: 'alice',
			game: counterGame.name,
		});
		await bame.lobbies.join({ userId: 'bob', lobbyId: lobby.id });
		const started = await bame.lobbies.start({
			userId: 'alice',
			lobbyId: lobby.id,
		});

		const aliceStore = createMatchStore(bame, counterGame, {
			matchId: started.id,
			userId: 'alice',
			slowActingMs: 200,
		});
		const bobStore = createMatchStore(bame, counterGame, {
			matchId: started.id,
			userId: 'bob',
		});

		try {
			await vi.advanceTimersByTimeAsync(10);
			expect(aliceStore.getSnapshot().isMyTurn).toBe(true);
			expect(aliceStore.canMove('add', 1)).toBe(true);
			expect(aliceStore.canMove('add', 0)).toBe(false);
			expect(aliceStore.checkMove('add', 1)).toBe('allowed');
			expect(aliceStore.checkMove('add', 0)).toBe('denied');
			expect(bobStore.canMove('add', 1)).toBe(false);
			expect(bobStore.getSnapshot().isWaitingForMe).toBe(false);

			const askRes = await aliceStore.moves.askOther('bob');
			expect(askRes.ok).toBe(true);
			expect(bobStore.getSnapshot().isMyTurn).toBe(false);
			expect(bobStore.getSnapshot().isWaitingForMe).toBe(true);
			expect(bobStore.canMove('reply')).toBe(true);

			// Duplicate in-flight move protection & slowActing timer
			let resolveMove!: (
				value: Awaited<ReturnType<typeof bame.matches.move>>,
			) => void;
			const origMove = bame.matches.move.bind(bame.matches);
			vi.spyOn(bame.matches, 'move').mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveMove = resolve;
					}),
			);
			const firstMove = aliceStore.moves.add(1);
			const duplicateMove = await aliceStore.moves.add(1);
			expect(duplicateMove).toEqual({
				ok: false,
				code: 'ACTION_IN_PROGRESS',
				error: 'Action already in progress',
			});
			expect(aliceStore.getSnapshot().acting).toBe(true);
			expect(aliceStore.getSnapshot().slowActing).toBe(false);
			await vi.advanceTimersByTimeAsync(200);
			expect(aliceStore.getSnapshot().slowActing).toBe(true);

			const realResult = await origMove({
				matchId: started.id,
				userId: 'alice',
				move: 'add',
				args: [1],
			});
			resolveMove(realResult);
			await firstMove;
			expect(aliceStore.getSnapshot().acting).toBe(false);
			expect(aliceStore.getSnapshot().slowActing).toBe(false);
			expect(aliceStore.getSnapshot().state?.count).toBe(1);

			// Stale client CONFLICT error reporting
			vi.spyOn(bame.matches, 'move').mockResolvedValueOnce({
				ok: false,
				error: 'Stale version',
				code: 'CONFLICT',
			});
			const conflictRes = await bobStore.moves.reply();
			expect(conflictRes.ok).toBe(false);
			expect(bobStore.getSnapshot().errorDetails?.code).toBe('CONFLICT');

			const forfeitRes = await bobStore.forfeit();
			expect(forfeitRes.ok).toBe(true);
			expect(aliceStore.getSnapshot().status).toBe('finished');
			expect(aliceStore.getSnapshot().result).toEqual({
				winner: 'alice',
				reason: 'bob forfeited',
			});
		} finally {
			aliceStore.destroy();
			bobStore.destroy();
		}
	});

	it('isolates snapshots when switching matchId or setting matchId to null', async () => {
		const bame = createBame({ games: [counterGame] });
		const l1 = await bame.lobbies.create({
			userId: 'alice',
			game: counterGame.name,
		});
		const m1 = await bame.lobbies.start({ userId: 'alice', lobbyId: l1.id });
		const l2 = await bame.lobbies.create({
			userId: 'alice',
			game: counterGame.name,
		});
		const m2 = await bame.lobbies.start({ userId: 'alice', lobbyId: l2.id });
		await bame.matches.move({
			matchId: m2.id,
			userId: 'alice',
			move: 'add',
			args: [3],
		});

		const store = createMatchStore(bame, counterGame, {
			matchId: m1.id,
			userId: 'alice',
		});

		try {
			await flush();
			expect(store.getSnapshot().state?.count).toBe(0);

			store.setScope(null, 'alice');
			expect(store.getSnapshot().state).toBeNull();
			expect(store.getSnapshot().connection).toBe('disconnected');

			store.setScope(m2.id, 'alice');
			await flush();
			expect(store.getSnapshot().state?.count).toBe(3);
		} finally {
			store.destroy();
		}
	});

	it('recovers active turn via pollIntervalMs when stream delivers no events', async () => {
		vi.useFakeTimers();
		const bame = createBame({ games: [counterGame] });
		const lobby = await bame.lobbies.create({
			userId: 'one',
			game: counterGame.name,
		});
		await bame.lobbies.join({ userId: 'two', lobbyId: lobby.id });
		const match = await bame.lobbies.start({
			userId: 'one',
			lobbyId: lobby.id,
		});

		vi.spyOn(bame.matches, 'subscribe').mockImplementation(
			(_matchId, _userId, _onUpdate, options) => {
				void options?.onReady?.();
				return () => {};
			},
		);

		const store = createMatchStore(bame, counterGame, {
			matchId: match.id,
			userId: 'two',
			pollIntervalMs: 100,
		});

		try {
			await vi.advanceTimersByTimeAsync(10);
			expect(store.getSnapshot().turn?.currentPlayerId).toBe('one');

			const res = await bame.matches.move({
				matchId: match.id,
				userId: 'one',
				move: 'add',
				args: [1],
			});
			expect(res.ok).toBe(true);
			expect(store.getSnapshot().turn?.currentPlayerId).toBe('one');

			await vi.advanceTimersByTimeAsync(100);
			expect(store.getSnapshot().turn?.currentPlayerId).toBe('two');
		} finally {
			store.destroy();
		}
	});
});

describe('createMatchesListStore', () => {
	it('ignores stale identity responses and superseded refreshes', async () => {
		const aDeferred = deferred<MatchView[]>();
		const bDeferred = deferred<MatchView[]>();
		const api = {
			matches: {
				list: vi
					.fn()
					.mockImplementationOnce(() => aDeferred.promise)
					.mockImplementationOnce(() => bDeferred.promise),
			},
		} as unknown as BameRuntime;

		const store = createMatchesListStore(api, { userId: 'a' });
		try {
			store.updateFilter({ userId: 'b' });
			expect(store.getSnapshot().matches).toEqual([]);

			bDeferred.resolve([{ id: 'b' } as MatchView]);
			await bDeferred.promise;
			aDeferred.resolve([{ id: 'a' } as MatchView]);
			await aDeferred.promise;
			expect(store.getSnapshot().matches.map((m) => m.id)).toEqual(['b']);
		} finally {
			store.destroy();
		}

		const oldRefresh = deferred<MatchView[]>();
		const latestRefresh = deferred<MatchView[]>();
		const api2 = {
			matches: {
				list: vi
					.fn()
					.mockReturnValueOnce(oldRefresh.promise)
					.mockReturnValueOnce(latestRefresh.promise),
			},
		} as unknown as BameRuntime;

		const store2 = createMatchesListStore(api2, { userId: 'a' });
		try {
			void store2.refresh();
			latestRefresh.resolve([{ id: 'latest' } as MatchView]);
			await latestRefresh.promise;
			oldRefresh.resolve([{ id: 'old' } as MatchView]);
			await oldRefresh.promise;
			expect(store2.getSnapshot().matches.map((m) => m.id)).toEqual(['latest']);
		} finally {
			store2.destroy();
		}
	});
});

describe('createMoveActionStore', () => {
	it('deduplicates concurrent actions, tracks slowPendingMs, and drops stale scope completions', async () => {
		vi.useFakeTimers();
		const store = createMoveActionStore('s1', { slowPendingMs: 200 });
		let resolveFirst!: (val: { ok: true }) => void;

		try {
			const first = store.run(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve;
					}),
			);
			expect(store.getSnapshot().pending).toBe(true);
			expect(await store.run(async () => ({ ok: true }))).toBe(false);

			await vi.advanceTimersByTimeAsync(200);
			expect(store.getSnapshot().slowPending).toBe(true);

			resolveFirst({ ok: true });
			expect(await first).toBe(true);
			expect(store.getSnapshot().pending).toBe(false);
			expect(store.getSnapshot().slowPending).toBe(false);

			// Changing scope invalidates in-flight completion
			let resolveScoped!: (val: { ok: false; error: string }) => void;
			const scopedPromise = store.run(
				() =>
					new Promise((resolve) => {
						resolveScoped = resolve;
					}),
			);
			store.setScope('s2');
			expect(store.getSnapshot().pending).toBe(false);
			resolveScoped({ ok: false, error: 'stale failure' });
			expect(await scopedPromise).toBe(false);
			expect(store.getSnapshot().error).toBeNull();
		} finally {
			store.destroy();
		}
	});
});

describe('resolveMatchResult', () => {
	it('resolves outcome only when status === "finished"', () => {
		expect(resolveMatchResult('active', { winner: 'Alice' })).toBeNull();
		expect(resolveMatchResult(null, { winner: 'Alice' })).toBeNull();
		expect(resolveMatchResult('finished', { winner: 'Bob' })).toEqual({
			outcome: 'win',
			winner: 'Bob',
			winners: ['Bob'],
			result: { winner: 'Bob' },
		});
		expect(resolveMatchResult('finished', { draw: true })).toEqual({
			outcome: 'draw',
			winner: null,
			winners: [],
			result: { draw: true },
		});
		expect(
			resolveMatchResult('finished', { winners: ['Alice', 'Bob'] }),
		).toMatchObject({
			outcome: 'win',
			winner: null,
			winners: ['Alice', 'Bob'],
		});
		expect(resolveMatchResult('finished', { winners: [] })).toMatchObject({
			outcome: 'loss',
			winners: [],
		});
	});
});

it('moves an unattended match on when its deadline passes', async () => {
	const bame = createBame({ games: [timedGame] });
	const store = createLocalMatchStore(bame, timedGame, {
		userId: 'watcher',
		players: ['absent', 'watcher'],
		autoSwitchSeat: false,
	});
	await vi.waitFor(() => expect(store.getSnapshot().view).not.toBeNull());
	expect(store.getSnapshot().view?.deadline).toBeTypeOf('number');
	await vi.waitFor(() => expect(store.getSnapshot().isMyTurn).toBe(true));
	expect(store.getSnapshot().state).toEqual({ passes: 1 });
	expect(store.getSnapshot().view).not.toHaveProperty('deadline');
	store.destroy();
});

it('accepts a move made before the first view has loaded', async () => {
	const bame = createBame({ games: [counterGame] });
	const started = await startLobbyMatch(bame.lobbies, {
		game: counterGame.name,
		players: ['alice', 'bob'],
		config: undefined,
	});
	const store = createMatchStore(bame, counterGame, {
		userId: 'alice',
		matchId: started.id,
	});
	expect(store.getSnapshot().view).toBeNull();
	expect(await store.moves.add(1)).toMatchObject({ ok: true });
	store.destroy();
});

describe('race moves', () => {
	const snap = defineGame({
		name: 'vanilla-match-snap',
		players: 8,
		turn: { raceMoves: ['grab'] },
		setup: () => ({ card: 1, takenBy: null as string | null }),
		moves: {
			flip: ({ state }) => {
				state.card += 1;
				state.takenBy = null;
			},
			grab: ({ state, player }, card: number) => {
				if (card !== state.card) return invalid({ code: 'CARD_GONE' });
				if (state.takenBy) return invalid({ code: 'TAKEN' });
				state.takenBy = player.id;
			},
		},
	});
	const seats = Array.from({ length: 8 }, (_, i) => `p${i}`);

	async function openStores() {
		const bame = createBame({ games: [snap] });
		const handler = createBameHandler(bame, { unsafeTrustClientIds: true });
		const { id: matchId } = await startLobbyMatch(bame.lobbies, {
			game: snap.name,
			players: seats,
			config: undefined,
		});
		const requests: string[] = [];
		/** Holds back the server's answer to a move while set. */
		const gate: { move?: string; opens?: Promise<void> } = {};
		const stores = seats.map((userId) =>
			createMatchStore(
				createBameClient({
					url: 'http://localhost/api/bame',
					fetch: async (input, init) => {
						const request = new Request(input, init);
						if (request.method === 'POST') {
							const { method, args } = await request.clone().json();
							if (method === 'move') {
								requests.push(args[0].move);
								if (args[0].move === gate.move) await gate.opens;
							}
						}
						return handler.fetch(request);
					},
				}),
				snap,
				{ matchId, userId },
			),
		);
		const seen = (check: (state: { takenBy: string | null }) => boolean) =>
			vi.waitFor(() => {
				for (const store of stores) {
					const { state } = store.getSnapshot();
					expect(state && check(state)).toBe(true);
				}
			});
		await seen(() => true);
		const destroy = () => {
			for (const store of stores) store.destroy();
		};
		return { stores, requests, gate, seen, destroy };
	}

	it('lets players who are not on turn tap at once, with one winner', async () => {
		const { stores, seen, destroy } = await openStores();
		try {
			expect(stores[5].getSnapshot().isMyTurn).toBe(false);
			expect(stores[5].canMove('grab', 1)).toBe(true);
			expect(stores[5].canMove('grab', 9)).toBe(false);
			expect(stores[5].canMove('flip')).toBe(false);
			const results = await Promise.all(stores.map((s) => s.moves.grab(1)));
			expect(
				results.map((r) => (r.ok ? 'ok' : (r.code ?? r.error))).sort(),
			).toEqual([...Array(7).fill('TAKEN'), 'ok']);
			await seen(
				({ takenBy }) => takenBy === seats[results.findIndex((r) => r.ok)],
			);
			expect(stores[5].canMove('grab', 1)).toBe(false);
		} finally {
			destroy();
		}
	});

	it('sends a tap while another action is in flight, but not the same tap twice', async () => {
		const { stores, requests, gate, destroy } = await openStores();
		const [store] = stores;
		const { promise, resolve } = deferred<void>();
		try {
			Object.assign(gate, { move: 'flip', opens: promise });
			const flip = store.moves.flip();
			const taps = [store.moves.grab(1), store.moves.grab(1)];
			expect(await taps[1]).toMatchObject({ code: 'ACTION_IN_PROGRESS' });
			expect(await taps[0]).toMatchObject({ ok: true });
			expect(store.getSnapshot().acting).toBe(true);
			expect(await store.moves.flip()).toMatchObject({
				code: 'ACTION_IN_PROGRESS',
			});
			resolve();
			// The turn's own move was decided before the grab, so it still conflicts.
			expect(await flip).toMatchObject({ code: 'CONFLICT' });
			expect(store.getSnapshot().acting).toBe(false);
			expect(requests).toEqual(['flip', 'grab']);
		} finally {
			resolve();
			destroy();
		}
	});
});

describe('watching a match without a seat', () => {
	it.each([
		['in process', 'eve'],
		['in process', undefined],
		['over HTTP', 'eve'],
		['over HTTP', undefined],
	])('stays live and refuses moves (%s, user %s)', async (where, userId) => {
		const server = createBame({ games: [counterGame] });
		const handler = createBameHandler(server, {
			unsafeTrustClientIds: true,
			canSpectate: () => true,
		});
		const bame =
			where === 'in process'
				? server
				: createBameClient({
						url: 'http://localhost/api/bame',
						fetch: (input, init) => handler.fetch(new Request(input, init)),
					});
		const { id } = await startLobbyMatch(server.lobbies, {
			game: counterGame.name,
			players: ['alice', 'bob'],
		});
		const store = createMatchStore(bame, counterGame, { userId, matchId: id });
		try {
			await vi.waitFor(() =>
				expect(store.getSnapshot()).toMatchObject({
					connection: 'connected',
					state: { count: 0 },
				}),
			);
			await server.matches.move({
				userId: 'alice',
				matchId: id,
				move: 'askOther',
				args: ['bob'],
			});
			await vi.waitFor(() =>
				expect(store.getSnapshot().turn?.waitingFor).toEqual(['bob']),
			);
			expect(store.getSnapshot()).toMatchObject({
				view: { playerId: null },
				isMyTurn: false,
				isWaitingForMe: false,
				error: null,
			});
			expect(store.canMove('add', 1)).toBe(false);
			for (const act of [() => store.moves.add(1), store.undo, store.forfeit])
				expect(await act()).toMatchObject({ ok: false, code: 'NOT_A_PLAYER' });
			expect(store.getSnapshot().acting).toBe(false);
			expect((await server.matches.get(id))?.version).toBe(2);
		} finally {
			store.destroy();
		}
	});
});

it.each([
	['spectators allowed', true],
	['spectators refused', false],
])('follows a seat that changes hands over HTTP (%s)', async (_, open) => {
	const server = createBame({ games: [counterGame] });
	const handler = createBameHandler(server, {
		unsafeTrustClientIds: true,
		canSpectate: () => open,
	});
	const bame = createBameClient({
		url: 'http://localhost/api/bame',
		fetch: (input, init) => handler.fetch(new Request(input, init)),
	});
	const { id } = await startLobbyMatch(server.lobbies, {
		game: counterGame.name,
		players: ['alice', 'bob'],
	});
	const openStore = async (userId: string) => {
		const store = createMatchStore(bame, counterGame, { userId, matchId: id });
		await vi.waitFor(() =>
			expect(store.getSnapshot().connection).toBe('connected'),
		);
		return store;
	};
	const alice = await openStore('alice');
	const early = open ? await openStore('carol') : undefined;
	expect(early?.canMove('add', 1) ?? false).toBe(false);
	await server.matches.assignSeat({
		matchId: id,
		playerId: 'alice',
		userId: 'carol',
	});
	const carol = early ?? (await openStore('carol'));
	try {
		await vi.waitFor(() =>
			expect(carol.getSnapshot()).toMatchObject({
				view: { playerId: 'alice' },
				isMyTurn: true,
				isWaitingForMe: true,
				error: null,
			}),
		);
		expect(carol.checkMove('add', 1)).toBe('allowed');
		await vi.waitFor(() =>
			expect(alice.getSnapshot()).toMatchObject(
				open
					? { connection: 'connected', isMyTurn: false, error: null }
					: { connection: 'error', errorDetails: { code: 'FORBIDDEN' } },
			),
		);
		expect(await alice.moves.add(1)).toMatchObject({ ok: false });
		expect(await carol.moves.add(1)).toMatchObject({ ok: true });
		expect(carol.getSnapshot()).toMatchObject({
			isMyTurn: false,
			state: { count: 1 },
		});
		expect(carol.canMove('add', 1)).toBe(false);
		expect(await carol.undo()).toMatchObject({ ok: true });
		expect(await carol.forfeit()).toMatchObject({ ok: true });
	} finally {
		alice.destroy();
		carol.destroy();
	}
});
