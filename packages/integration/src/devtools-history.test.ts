/**
 * Devtools history flows on a real runtime, end to end: a sandbox game on
 * `createBame({ allowMatchLoad })`, devtools' `runtimeHistory`, bots driven by
 * `@bame/vanilla`'s controller and `@bame/bot`'s step runner (as a React/Vue
 * app does). Fork, scenario and snapshot import replace the match in place;
 * the bots must keep playing and the stored version must advance by one.
 */
import { runBotStep } from '@bame/bot';
import {
	type BameRuntime,
	createBame,
	defineGame,
	type Match,
	type MatchView,
} from '@bame/core';
import { numberField, targetField } from '@bame/core/patterns';
import {
	createTimeline,
	defineScenario,
	exportSnapshot,
	importSnapshot,
	runScenario,
} from '@bame/core/replay';
import { type DevtoolsHistory, runtimeHistory } from '@bame/devtools';
import {
	createSandboxGame,
	defineSandboxAction,
	defineSandboxPlugin,
	type SandboxContext,
	type SandboxState,
} from '@bame/sandbox';
import { createBotTurnController } from '@bame/vanilla';
import { afterEach, describe, expect, it, vi } from 'vitest';

const GOAL = 10;

interface RaceState {
	score: Record<string, number>;
}

const race = defineGame({
	name: 'race',
	players: 2,
	setup: ({ players }): RaceState => ({
		score: Object.fromEntries(players.map((p) => [p.id, 0])),
	}),
	moves: {
		advance: ({ state, player, endTurn }) => {
			state.score[player.id] += 1;
			return endTurn();
		},
	},
	endIf: ({ state }) => {
		const winner = Object.keys(state.score).find(
			(id) => state.score[id] >= GOAL,
		);
		return winner ? { winner } : undefined;
	},
});

const setScore = defineSandboxAction({
	id: 'race:set-score',
	label: 'Set score',
	fields: {
		playerId: { ...targetField('player'), label: 'Player' },
		score: { ...numberField({ max: GOAL - 1 }), label: 'Score' },
	},
	execute(ctx: SandboxContext<RaceState>, { playerId, score }) {
		ctx.state.score[playerId] = score;
	},
});

const game = createSandboxGame(
	race,
	defineSandboxPlugin<RaceState>({ id: 'race', actions: [setScore] }),
);

const PLAYERS = ['human', 'bot'];

/** The bot seat as an app wires it: subscription → controller → step runner. */
function driveBot(bame: BameRuntime, matchId: string) {
	let view: MatchView<RaceState> | null = null;
	let revision = 0;
	const steps: string[] = [];
	const versions: number[] = [];
	const options = () => ({
		matchId,
		state: view?.state ?? null,
		turn: view?.turn ?? null,
		aiPlayers: new Set(['bot']),
		enabled: view?.status === 'active',
		delayMs: 0,
		bame,
		resetKey: revision,
		runStep: async ({
			actor,
			resetKey,
		}: {
			actor: string;
			resetKey: unknown;
		}) => {
			const result = await runBotStep({
				runtime: bame,
				matchId,
				botId: actor,
				decide: () => [{ move: 'advance' }],
				// A replaced match starts the loop guard over.
				generation: resetKey,
			});
			steps.push(result.status);
		},
	});
	const controller = createBotTurnController<RaceState>(options());
	const unsubscribe = bame.matches.subscribe<RaceState>(
		matchId,
		'bot',
		(next, version) => {
			versions.push(version);
			view = next;
			controller.update(options());
		},
	);
	return {
		steps,
		versions,
		/** What the devtools host does after `history.loadMatch` (its `revision`). */
		replaced() {
			revision += 1;
			controller.update(options());
		},
		destroy() {
			unsubscribe();
			controller.destroy();
		},
	};
}

async function setup() {
	const bame = createBame({ games: [game], allowMatchLoad: true });
	const lobby = await bame.lobbies.create({
		userId: 'human',
		game: game.name,
	});
	await bame.lobbies.join({ userId: 'bot', lobbyId: lobby.id });
	const { id: matchId } = await bame.lobbies.start({
		userId: 'human',
		lobbyId: lobby.id,
	});
	const history = runtimeHistory(game, bame.matches, matchId);
	const bot = driveBot(bame, matchId);
	cleanups.push(bot.destroy);
	const full = async () => {
		const match = await history.getMatch();
		if (!match) throw new Error('match missing');
		return match as Match<SandboxState<RaceState>>;
	};
	/** Load through devtools' history and check the stored version is the next one. */
	const load = async (
		match: Parameters<DevtoolsHistory['loadMatch']>[0],
	): Promise<void> => {
		const before = (await full()).version;
		await history.loadMatch(match);
		expect((await full()).version).toBe(before + 1);
		bot.replaced();
	};
	const humanAdvances = async () => {
		const result = await bame.matches.move({
			matchId,
			userId: 'human',
			move: 'advance',
		});
		expect(result).toMatchObject({ ok: true });
	};
	/** Wait until it is the human's turn again with the given score. */
	const humanToPlay = (score: Record<string, number>) =>
		vi.waitFor(async () => {
			const match = await full();
			expect(match.turn.currentPlayerId).toBe('human');
			expect(match.state.score).toEqual(score);
		});
	return { bame, matchId, bot, full, load, humanAdvances, humanToPlay };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('devtools history on a live runtime with bots', () => {
	it('forks, loads a scenario and imports a snapshot; bots keep playing', async () => {
		const t = await setup();

		await t.humanAdvances();
		await t.humanToPlay({ human: 1, bot: 1 });
		await t.humanAdvances();
		await t.humanToPlay({ human: 2, bot: 2 });

		// Fork right before the bot's last move: same turn, same state it already
		// acted on. Without a new loop-guard generation the bot would skip it and freeze.
		const played = await t.full();
		const timeline = createTimeline(game, played);
		expect(timeline.broken).toEqual([]);
		await t.load(timeline.fork(played.history.length - 1));
		await t.humanToPlay({ human: 2, bot: 2 });
		expect(t.bot.steps).toEqual(['moved', 'moved', 'moved']);

		const snapshot = JSON.parse(
			JSON.stringify(exportSnapshot(game, await t.full())),
		);

		// A scenario: the bot one point from the goal; it wins on its move.
		const scenario = defineScenario(game, {
			id: 'bot-about-to-win',
			label: 'Bot about to win',
			players: PLAYERS,
			script: [
				[
					'human',
					'sandboxEdit',
					'race:set-score',
					{ playerId: 'bot', score: GOAL - 1 },
				],
				['human', 'advance'],
			],
		});
		await t.load(runScenario(scenario, { id: t.matchId }));
		await vi.waitFor(async () =>
			expect(await t.full()).toMatchObject({
				status: 'finished',
				result: { winner: 'bot' },
			}),
		);

		// Import the exported snapshot over the finished match: play resumes.
		const imported = importSnapshot(game, snapshot);
		expect(imported.via).toBe('replay');
		await t.load(imported.match);
		expect(await t.full()).toMatchObject({ status: 'active' });
		await t.humanAdvances();
		await t.humanToPlay({ human: 3, bot: 3 });

		// Every version the bot's seat saw is consecutive: moves and loads alike.
		const { versions } = t.bot;
		expect(versions).toEqual(
			Array.from({ length: versions.length }, (_, i) => versions[0] + i),
		);
		expect(versions.at(-1)).toBe((await t.full()).version);
	});
});
