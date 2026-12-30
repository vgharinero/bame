import {
	BameError,
	type BameRuntime,
	createBame,
	defineGame,
	invalid,
	type MatchView,
} from '@bame/core';
import { describe, expect, it, vi } from 'vitest';
import {
	type BotMatchRuntime,
	createBotStepMemory,
	runBotStep,
} from './step.js';
import { rankCandidates } from './utility.js';

interface State {
	total: number;
	secret: number;
}

const game = defineGame({
	name: 'bot-step-test',
	players: 2,
	turn: { movesPerTurn: 10 },
	setup: (): State => ({ total: 0, secret: 3 }),
	moves: {
		add: ({ state }, n: number) => {
			if (n === state.secret)
				return invalid({ code: 'HIDDEN', message: 'secret number' });
			state.total += n;
		},
		noop: () => {},
		fail: () => invalid({ code: 'NOPE' }),
		end: ({ endTurn }) => endTurn(),
	},
});

async function setup() {
	const bame = createBame({ games: [game] });
	const lobby = await bame.lobbies.create({ userId: 'a', game: game.name });
	await bame.lobbies.join({ userId: 'b', lobbyId: lobby.id });
	const match = await bame.lobbies.start({ userId: 'a', lobbyId: lobby.id });
	const runtime: BotMatchRuntime = bame;
	const state = async () =>
		((await bame.matches.get<State>(match.id, 'a')) as MatchView<State>).state;
	return { bame, runtime, matchId: match.id, state };
}

// Compile-time check: the shared runtime interface satisfies the step runner.
export const fromRuntime = (runtime: BameRuntime): BotMatchRuntime => runtime;

describe('runBotStep', () => {
	it('submits the best candidate through the runtime', async () => {
		const { runtime, matchId, state } = await setup();
		const result = await runBotStep<State>({
			runtime,
			matchId,
			botId: 'a',
			decide: () => [
				{ move: 'add', args: [5] },
				{ move: 'add', args: [1] },
			],
		});
		expect(result).toMatchObject({
			status: 'moved',
			action: { move: 'add', args: [5] },
			attempts: 1,
		});
		expect((await state()).total).toBe(5);
	});

	it('stays idle when the bot is not awaited or the match is missing', async () => {
		const { runtime, matchId } = await setup();
		const decide = vi.fn(() => [{ move: 'noop' }]);
		expect(
			await runBotStep({ runtime, matchId, botId: 'b', decide }),
		).toMatchObject({ status: 'idle', reason: 'not-awaiting' });
		expect(
			await runBotStep({ runtime, matchId: 'missing', botId: 'a', decide }),
		).toMatchObject({ status: 'idle', reason: 'missing' });
		expect(decide).not.toHaveBeenCalled();
	});

	it('plays a seat that was handed to the bot, and no longer for the one that had it', async () => {
		const { bame, runtime, matchId, state } = await setup();
		const decide = vi.fn((view: MatchView<State>) => [
			{ move: 'add', args: [view.playerId === 'a' ? 5 : 1] },
		]);
		const step = (botId: string) =>
			runBotStep<State>({ runtime, matchId, botId, decide });
		await bame.matches.assignSeat({ matchId, playerId: 'a', userId: 'bot' });
		expect(await step('a')).toMatchObject({ reason: 'not-awaiting' });
		expect(decide).not.toHaveBeenCalled();
		expect(await step('bot')).toMatchObject({ status: 'moved' });
		expect((await state()).total).toBe(5);
	});

	it('falls through hidden-information rejections listed in retryOn', async () => {
		const { runtime, matchId, state } = await setup();
		const decide = () =>
			rankCandidates([
				{
					action: { move: 'add', args: [3] },
					utility: 10,
					retryOn: ['HIDDEN'],
				},
				{ action: { move: 'add', args: [2] }, utility: 5 },
			]);
		const result = await runBotStep<State>({
			runtime,
			matchId,
			botId: 'a',
			decide,
		});
		expect(result).toMatchObject({
			status: 'moved',
			action: { move: 'add', args: [2] },
			attempts: 2,
		});
		expect((await state()).total).toBe(2);

		// A global retryOn list (or predicate) works too.
		const viaOption = await runBotStep<State>({
			runtime,
			matchId,
			botId: 'a',
			retryOn: (failure) => failure.code === 'HIDDEN',
			decide: () => [
				{ move: 'add', args: [3] },
				{ move: 'add', args: [4] },
			],
		});
		expect(viaOption).toMatchObject({ status: 'moved', attempts: 2 });
	});

	it('halts on rejections that are not retryable', async () => {
		const { runtime, matchId, state } = await setup();
		const promise = runBotStep({
			runtime,
			matchId,
			botId: 'a',
			decide: () => [
				{ move: 'add', args: [3] },
				{ move: 'add', args: [1] },
			],
		});
		await expect(promise).rejects.toBeInstanceOf(BameError);
		await expect(
			runBotStep({
				runtime,
				matchId,
				botId: 'a',
				decide: () => [{ move: 'fail' }, { move: 'add', args: [1] }],
			}),
		).rejects.toMatchObject({ code: 'NOPE' });
		expect((await state()).total).toBe(0);
	});

	it('never retries fatal transport/identity codes', async () => {
		const { bame, matchId } = await setup();
		const move = vi.fn(async () => ({
			ok: false as const,
			error: 'stale',
			code: 'CONFLICT',
		}));
		const runtime: BotMatchRuntime = {
			matches: { get: bame.matches.get, move },
		};
		await expect(
			runBotStep({
				runtime,
				matchId,
				botId: 'a',
				retryOn: ['CONFLICT'],
				decide: () => [{ move: 'noop' }, { move: 'add', args: [1] }],
			}),
		).rejects.toMatchObject({ code: 'CONFLICT' });
		expect(move).toHaveBeenCalledTimes(1);
	});

	it('propagates thrown transport errors', async () => {
		const { bame, matchId } = await setup();
		const runtime: BotMatchRuntime = {
			matches: {
				get: bame.matches.get,
				move: async () => {
					throw new Error('offline');
				},
			},
		};
		await expect(
			runBotStep({
				runtime,
				matchId,
				botId: 'a',
				decide: () => [{ move: 'noop' }],
			}),
		).rejects.toThrow('offline');
	});

	it('skips (state, action) pairs that already succeeded this turn', async () => {
		const { runtime, matchId } = await setup();
		const memory = createBotStepMemory();
		const decide = () => [{ move: 'noop' }, { move: 'add', args: [1] }];
		const run = () =>
			runBotStep({ runtime, matchId, botId: 'a', decide, memory });
		expect(await run()).toMatchObject({ action: { move: 'noop' } });
		// The no-op left the state unchanged, so it would loop forever without the guard.
		expect(await run()).toMatchObject({ action: { move: 'add', args: [1] } });
		expect(await run()).toMatchObject({ action: { move: 'noop' } });
	});

	it('enforces maxUsesPerTurn per usage key and resets on a new turn', async () => {
		const { runtime, matchId, state } = await setup();
		const memory = createBotStepMemory();
		const decide = () =>
			rankCandidates([
				{
					action: { move: 'add', args: [5] },
					utility: 9,
					usageKey: 'add',
					maxUsesPerTurn: 2,
				},
				{
					action: { move: 'add', args: [4] },
					utility: 8,
					usageKey: 'add',
					maxUsesPerTurn: 2,
				},
				{ action: { move: 'end' }, utility: 0, priority: 'fallback' },
			]);
		const run = (botId = 'a') =>
			runBotStep({ runtime, matchId, botId, decide, memory });
		expect(await run()).toMatchObject({ action: { args: [5] } });
		expect(await run()).toMatchObject({ action: { args: [5] } });
		expect(await run()).toMatchObject({ action: { move: 'end' } });
		expect((await state()).total).toBe(10);
		// New turn for 'b' gets a fresh budget.
		expect(await run('b')).toMatchObject({ action: { args: [5] } });
	});

	it('starts with empty memory in a new generation (match replaced in place)', async () => {
		const { runtime, matchId } = await setup();
		const decide = () => [{ move: 'noop' }];
		const run = (generation?: unknown) =>
			runBotStep({ runtime, matchId, botId: 'a', decide, generation });
		expect(await run()).toMatchObject({ status: 'moved' });
		// Same turn, same state: the guard skips the no-op...
		expect(await run()).toMatchObject({ status: 'idle', reason: 'exhausted' });
		// ...until the match is replaced in place (fork, import, undo).
		expect(await run(1)).toMatchObject({ status: 'moved' });
		expect(await run(1)).toMatchObject({ status: 'idle', reason: 'exhausted' });
		expect(await run(2)).toMatchObject({ status: 'moved' });
	});

	it('returns exhausted when every candidate is filtered out', async () => {
		const { runtime, matchId } = await setup();
		expect(
			await runBotStep({ runtime, matchId, botId: 'a', decide: () => [] }),
		).toMatchObject({ status: 'idle', reason: 'exhausted', attempts: 0 });
	});

	it('re-checks the guard after rejected attempts', async () => {
		const { runtime, matchId } = await setup();
		let pending = true;
		const guard = () => pending;
		expect(
			await runBotStep({
				runtime,
				matchId,
				botId: 'a',
				guard: () => false,
				decide: () => [{ move: 'noop' }],
			}),
		).toMatchObject({ status: 'idle', reason: 'guard' });
		const result = await runBotStep({
			runtime,
			matchId,
			botId: 'a',
			guard,
			decide: () => {
				pending = false; // e.g. the trade was withdrawn while we decided
				return [{ move: 'fail' }, { move: 'noop' }];
			},
		});
		expect(result).toMatchObject({
			status: 'idle',
			reason: 'guard',
			attempts: 1,
		});
	});
});
