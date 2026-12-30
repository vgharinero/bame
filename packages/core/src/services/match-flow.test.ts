import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineGame, type Match, type MatchView } from '../engine/index.js';
import { memoryStorage } from '../store/index.js';
import { createBame } from './create-bame.js';
import { startLobbyMatch } from './lobbies.js';
import type { BameHooks } from './matches.js';
import { createBameClient, createBameHandler } from './network.js';

const players = Array.from({ length: 8 }, (_, i) => `p${i}`);

const table = defineGame({
	name: 'table',
	players: { min: 2, max: 8 },
	setup: () => ({ tips: 0, passes: 0, broken: false }),
	moves: {
		ask: ({ waitFor }) => waitFor('all'),
		pass: ({ state, turn, player, waitFor, endTurn }) => {
			state.passes += 1;
			const left = (turn.waitingFor ?? []).filter((id) => id !== player.id);
			if (left.length === 0) {
				waitFor(null);
				return endTurn();
			}
			waitFor(left);
		},
		tip: ({ state, waitFor }) => {
			state.tips += 1;
			waitFor('opponents', { newQuestion: true });
		},
		/** The turn owner changes the terms without answering. */
		change: ({ state, waitFor }) => {
			state.tips += 1;
			waitFor(['p1']);
		},
		offer: ({ waitFor }) => waitFor(['p1', 'p2']),
		breakTimeout: ({ state, keepTurn }) => {
			state.broken = true;
			return keepTurn();
		},
	},
	onForfeit: () => {},
	turnTimeout: {
		ms: 1000,
		action: ({ state }) =>
			({ move: state.broken ? 'missing' : 'pass' }) as { move: 'pass' },
	},
});

async function start(hooks?: BameHooks, onError?: (error: unknown) => void) {
	const storage = memoryStorage();
	const bame = createBame({ games: [table], storage, hooks, onError });
	const handler = createBameHandler(bame, { unsafeTrustClientIds: true });
	const client = createBameClient({
		url: 'http://localhost/api/bame',
		fetch: (input, init) => handler.fetch(new Request(input, init)),
	});
	const { id: matchId } = await startLobbyMatch(bame.lobbies, {
		game: table.name,
		players,
		config: undefined,
	});
	const act = (
		userId: string,
		move: keyof typeof table.moves,
		expectedVersion?: number,
	) =>
		client.matches.move({
			userId,
			matchId,
			move,
			...(expectedVersion
				? { expectedVersion, requestId: crypto.randomUUID() }
				: {}),
		});
	const get = async () =>
		(await bame.matches.get(matchId, 'p0')) as MatchView<{
			tips: number;
			passes: number;
		}>;
	return { bame, storage, client, matchId, act, get };
}

afterEach(() => vi.useRealTimers());

describe('simultaneous answers', () => {
	it('accepts every answer when the whole table replies at once', async () => {
		const { act, get } = await start();
		await act('p0', 'ask');
		const { version } = await get();
		const results = await Promise.all(
			players.map((id) => act(id, 'pass', version)),
		);
		expect(results.map((r) => r.ok)).toEqual(players.map(() => true));
		const view = await get();
		expect(view.state.passes).toBe(8);
		expect(view.turn).toMatchObject({ currentPlayerId: 'p1' });
		expect(view.turn.waitingFor).toBeUndefined();
	});

	it('rejects a second answer, a changed question and an ordinary late move', async () => {
		const { act, get } = await start();
		const conflict = { ok: false, code: 'CONFLICT' };
		await act('p0', 'ask');
		const { version } = await get();
		expect(await act('p1', 'pass', version)).toMatchObject({ ok: true });
		// p1 already answered from this version (double tap).
		expect(await act('p1', 'pass', version)).toMatchObject(conflict);
		// p2 tips, so p3 must see it before passing.
		expect(await act('p2', 'tip', version)).toMatchObject({ ok: true });
		expect(await act('p3', 'pass', version)).toMatchObject(conflict);
		const tipped = (await get()).version;
		expect(await act('p3', 'pass', tipped)).toMatchObject({ ok: true });
		expect(await act('p4', 'pass', tipped)).toMatchObject({ ok: true });
	});

	it('rejects an answer to an offer the turn owner has since changed', async () => {
		const { act, get } = await start();
		await act('p0', 'offer');
		const { version } = await get();
		await act('p0', 'change', version);
		expect(await act('p1', 'pass', version)).toMatchObject({
			ok: false,
			code: 'CONFLICT',
		});
	});
});

describe('leaving a match', () => {
	it('lets several players leave at once while the rest play on', async () => {
		const notified: string[] = [];
		const ended = vi.fn();
		const { client, matchId, act, get } = await start({
			onNotify: (n) => void notified.push(`${n.type}:${n.toPlayerIds}`),
			onMatchEnd: ended,
		});
		const { version } = await get();
		const leave = (userId: string) =>
			client.matches.forfeit({
				userId,
				matchId,
				expectedVersion: version,
				requestId: crypto.randomUUID(),
			});
		const left = await Promise.all(['p5', 'p6', 'p7'].map(leave));
		expect(left.every((r) => r.ok)).toBe(true);
		expect((await leave('p0')).ok).toBe(true);
		expect(ended).not.toHaveBeenCalled();
		expect(notified.at(-1)).toBe('your_turn:p1');
		const view = await get();
		expect(view.status).toBe('active');
		expect([...(view.turn.eliminated ?? [])].sort()).toEqual([
			'p0',
			'p5',
			'p6',
			'p7',
		]);
		expect((await act('p1', 'pass')).ok).toBe(true);
	});
});

describe('deadlines', () => {
	it('acts for absent players when anyone reads the match, and rejects late moves', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const onMove = vi.fn();
		const { act, get } = await start({ onMove });
		await act('p0', 'ask');
		const asked = await get();
		expect(asked.deadline).toBe(Date.now() + 1000);
		await act('p3', 'pass');
		onMove.mockClear();

		vi.setSystemTime(Date.now() + 999);
		expect((await get()).version).toBe(asked.version + 1);
		vi.setSystemTime(Date.now() + 1);
		expect(await act('p1', 'pass', asked.version)).toMatchObject({
			ok: false,
			code: 'CONFLICT',
		});
		const view = await get();
		expect(view.turn).toMatchObject({ currentPlayerId: 'p1' });
		expect(view.state.passes).toBe(8);
		expect(view.deadline).toBe(Date.now() + 1000);
		expect(onMove).toHaveBeenCalledTimes(7);
		expect(onMove.mock.calls[0][0]).toMatchObject({
			playerId: 'p0',
			move: 'pass',
			timedOut: true,
		});
	});

	it('moves unopened matches on with expireDue, once per period', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const { bame, storage, matchId } = await start();
		expect(await bame.matches.expireDue()).toBe(0);
		vi.setSystemTime(Date.now() + 5000);
		const swept = await Promise.all([
			bame.matches.expireDue(),
			bame.matches.expireDue(),
		]);
		expect(swept[0] + swept[1]).toBe(1);
		const match = await storage.get<Match>('matches', matchId);
		expect(match?.turn.currentPlayerId).toBe('p1');
		expect(await bame.matches.expireDue()).toBe(0);
	});

	it('reports a rejected timeout action and leaves the match playable', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const onError = vi.fn();
		const { act, get } = await start(undefined, onError);
		await act('p0', 'breakTimeout');
		vi.setSystemTime(Date.now() + 5000);
		expect((await get()).turn.currentPlayerId).toBe('p0');
		expect(onError).toHaveBeenCalledWith(
			expect.objectContaining({ code: 'UNKNOWN_MOVE' }),
			expect.objectContaining({ operation: 'match.timeout' }),
		);
		expect((await act('p0', 'pass')).ok).toBe(true);
	});
});

describe('time banks', () => {
	it('charges real thinking time across turns and acts for whoever runs out', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const onMove = vi.fn();
		const chess = defineGame({
			name: 'chess',
			players: 2,
			setup: () => ({ moves: 0 }),
			moves: {
				go: ({ state }) => {
					state.moves += 1;
				},
				skip: () => {},
			},
			turnTimeout: {
				bank: { ms: 60_000, incrementMs: 2000 },
				action: ({ clock, state }) =>
					clock === 'bank' && state.moves < 10 ? { move: 'skip' } : 'forfeit',
			},
		});
		const bame = createBame({ games: [chess], hooks: { onMove } });
		const { id: matchId } = await startLobbyMatch(bame.lobbies, {
			game: chess.name,
			players: ['w', 'b'],
			config: undefined,
		});
		const after = (ms: number) => vi.setSystemTime(Date.now() + ms);
		const go = async (userId: string) => {
			const result = await bame.matches.move({ userId, matchId, move: 'go' });
			if (!result.ok) throw new Error(result.error);
			return result.view;
		};
		after(40_000);
		await go('w');
		after(5000);
		const view = await go('b');
		expect(view.banks).toEqual({ w: 22_000, b: 57_000 });
		expect(view.deadline).toBe(Date.now() + 22_000);

		after(21_999);
		expect(await bame.matches.expireDue()).toBe(0);
		after(1);
		expect(
			await bame.matches.move({ userId: 'w', matchId, move: 'go' }),
		).toEqual(expect.objectContaining({ ok: false, code: 'NOT_YOUR_TURN' }));
		expect(onMove).toHaveBeenLastCalledWith(
			expect.objectContaining({ playerId: 'w', move: 'skip', timedOut: true }),
		);

		// Everybody is gone for a day: one step per visit, not one per missed deadline.
		const { version } = (await bame.matches.get(matchId)) as MatchView;
		after(86_400_000);
		await bame.matches.get(matchId);
		expect(await bame.matches.get(matchId)).toMatchObject({
			version: version + 1,
			banks: { w: 10_000, b: 10_000 },
			deadline: Date.now() + 10_000,
		});
	});
});
