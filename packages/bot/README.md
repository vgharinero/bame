# @bame/bot

**Domain-agnostic bot toolkit for Bame games: seeded personalities, utility-AI ranking, a loop-safe step runner, and budgeted lookahead search (Flat Monte Carlo, Expectimax, MCTS) over the real `@bame/core` rules engine.**

`@bame/bot` depends only on `@bame/core`. It has no DOM or framework dependency, so the same bot runs in a browser tab, a Node server, or a headless simulation. Scheduling and "thinking" delays belong to `createBotTurnController` in `@bame/vanilla`. This package decides *what* to play.

| Game shape | Recommended approach |
| :--- | :--- |
| Rich action catalogs where 1-ply heuristics suffice | `ActionUtility` heuristics + `botActions` + `runBotStep` |
| Placement/drafting where the immediate score misleads | `flatMonteCarlo` with a greedy rollout policy |
| Dice battles, tile bags, small branching factors | `expectimax` with exact `outcomes` or sampled chance |
| Long-horizon N-player planning with hidden information | `mcts` with `determinize` |

---

## Installation

```bash
pnpm add @bame/bot @bame/core
```

| Import | Contents |
| :--- | :--- |
| `@bame/bot` | Everything below |
| `@bame/bot/search` | Search only: `createCoreModel`, `flatMonteCarlo`, `expectimax`, `mcts`, budgets, policies |

---

## 1. Personalities & seeded randomness

```ts
import {
	applyPersonalityDeltas,
	defineBotDifficulties,
	pickBalancedPersonality,
	resolveBotContext,
	type BotPersonality,
	type DifficultyOf,
} from '@bame/bot';

type Trait = 'economy' | 'aggression' | 'trade';

const personalities: BotPersonality<Trait>[] = [
	{ id: 'balanced', balancedPool: true, weights: {} },
	{ id: 'merchant', balancedPool: true, weights: { trade: 0.9, economy: 0.5 } },
	{ id: 'warlord', balancedPool: true, weights: { aggression: 0.95, trade: -0.3 } },
];

// Expansions patch weights with clamped deltas (unknown ids/traits throw).
const catalog = applyPersonalityDeltas(
	personalities,
	{ warlord: { aggression: 0.1 } },
	{ traits: ['economy', 'aggression', 'trade'], source: 'expansion' },
);

// Lobby rosters: least-used personality from the balanced pool.
const next = pickBalancedPersonality(catalog, ['merchant']); // 'warlord'

// Games own their difficulty ladder; the keys become a typed union heuristics can branch on.
const difficulties = defineBotDifficulties({
	easy: { jitter: 4.5 },
	normal: { jitter: 1 },
	hard: { jitter: 0 },
	brutal: { jitter: 0 },
});
type Difficulty = DifficultyOf<typeof difficulties>; // 'easy' | 'normal' | 'hard' | 'brutal'

// Per-decision context. Seeded profiles get a PRNG keyed on seed:turn:movesMade:botId,
// so reloads and replays make identical choices.
const bot = resolveBotContext({
	personalities: catalog,
	difficulties, // `defaultDifficulty` becomes required if the ladder has no 'normal'
	botId: 'p2',
	profile: { difficulty: 'brutal', personality: next, seed: matchId },
	turn: view.turn,
});
if (bot.difficulty === 'brutal') {
	/* typed */
}
```

- Omit `difficulties` to use `DEFAULT_BOT_DIFFICULTIES` (`easy` / `normal` / `hard`).
- `isBotDifficulty(difficulties, value)` validates lobby or URL input. Unknown levels in a profile resolve to the default.
- Pass the same table to `botActions` / `rankCandidates` (`difficulties`) so each level's `jitter` applies.

Randomness comes from `@bame/core`'s `GameRandom`, the same interface game moves receive. Seeded contexts draw from `createGameRandom` keyed on `seed:turn:movesMade:botId`, and every search accepts a seed string or a `GameRandom`.

---

## 2. Utility AI ranking

Heuristics use `@bame/core/patterns`' `ActionUtility` (the `ai` field of `defineAction`). Attach one to each action, card, or structure definition. Heuristics receive the same projected view a human sees.

```ts
import { actionSource, botActions, utilitySource } from '@bame/bot';
import type { ActionUtility } from '@bame/core/patterns';

const blockTile: ActionUtility<string, View, Bot, Trait> = {
	candidates: (view) => view.state.tiles,
	utility: (view, tile, bot) => scoreBlockTarget(view, tile),
	priority: 'required', // required > optional > fallback, regardless of utility
	tags: ['aggression'], // personality bias
	maxUsesPerTurn: 1, // enforced by runBotStep
};

const ranked = botActions(
	view,
	[
		utilitySource(blockTile, (tile) => ({ move: 'blockTile', args: [tile] }), {
			retryOn: ['HIDDEN_CARD'], // hidden-info rejections fall through to the next candidate
		}),
		// defineAction definitions: ai + hiddenRejections + permission 'waiting' => required
		...Object.values(actions).map((def) =>
			actionSource(def, (payload) => ({ move: 'performAction', args: [def.id, payload] })),
		),
		(view) => [{ action: { move: 'endTurn' }, utility: 0, priority: 'fallback' }],
	],
	{
		bot,
		difficulties,
		isAllowed: (a) => game.checkMove?.(view, a.move, a.args ?? []) !== 'denied',
		isConfident: (utility) => utility >= 100, // immediate wins skip bias + jitter
	},
);
```

Ranking rules (`rankCandidates`):
1. Illegal candidates (`isAllowed`) are dropped before their utility thunk runs.
2. Optional candidates with negative utility are pruned (`pruneNegative`).
3. For optional, non-confident candidates, the score gets **trait bias** (±`traitScale`) plus **difficulty jitter** (from the ladder's `jitter`; only when seeded).
4. Sort order: priority tier → score → seeded tie-break → canonical key (`canonicalJson`). Duplicates are removed.

---

## 3. Loop-safe step runner

```ts
import { runBotStep } from '@bame/bot';

createBotTurnController({
	// ...
	runStep: ({ bame, matchId, actor, resetKey }) =>
		runBotStep<View>({
			runtime: bame,
			matchId,
			botId: actor,
			decide: (view) => botActions(view, sources, { bot: contextFor(view, actor) }),
			guard: (view) => tradeStillPending(view, actor), // optional
			generation: resetKey, // a replaced match starts the loop guard over
		}),
});
```

Each call makes **at most one successful move**. Candidates are tried best-first:
- A `(state fingerprint, action)` pair that already succeeded this turn is skipped, which stops no-op loops. The memory is a bounded per-runtime `WeakMap`, keyed per `(matchId, botId)` and reset on a new turn or a new `generation`.
- `botId` is the bot's user ID. To let a bot continue for a player who left, hand it the seat on the server with `bame.matches.assignSeat({ matchId, playerId, userId: botId })`; its seat is then `view.playerId`, so use that, not `botId`, inside `decide`. The bot turn controller (`useBotTurn`) follows such seats when you also pass it `players: view.players`.
- When a match is replaced in place (undo to an earlier turn, a devtools fork, import or scenario), pass a new `generation`: otherwise the bot skips moves it already made from the same state in the same turn. With the controller, change its `resetKey` (`useBotTurn({ resetKey })` in React/Vue) and forward it: `runStep: ({ resetKey, ... }) => runBotStep({ ..., generation: resetKey })`.
- `maxUsesPerTurn` is counted per `usageKey`.
- Only `retryOn` codes fall through to the next candidate. Any other rejection throws a `BameError`. `DEFAULT_FATAL_CODES` (`CONFLICT`, `FORBIDDEN`, `NOT_YOUR_TURN`, …) always halt, and thrown transport errors propagate.
- By default the bot only acts when core's `isAwaitingPlayer(view, view.playerId)` holds, and never without a seat (override with `shouldAct`).
- For a game's `raceMoves`, the bot is usually not awaited and may lose the race. Pass `shouldAct: () => true` and a `guard` that says what it is after is still there (`(view) => view.state.takenBy === null`): losing then ends the step as `idle` instead of throwing. Give each bot its own controller with an explicit `actor`, because the default one only follows awaited players.

It returns `{ status: 'moved', action, view }` or `{ status: 'idle', reason }`.

---

## 4. Lookahead search

### Forward model over the real engine

```ts
import { createCoreModel, mcts, rankedSearchActions } from '@bame/bot/search';

const model = createCoreModel({
	game,
	actions: (match, playerId) => legalMovesFor(match.state, playerId), // BotMove[]
	evaluate: (view, playerId) => estimateWinChance(view, playerId), // ideally [0, 1]
	determinize: (match, observer, random) => shuffleUnseenCards(match, observer, random),
});

const result = mcts(model, match, {
	budget: { iterations: 2000, timeMs: 150 },
	random: `${matchId}:${match.version}`,
});
result.action; // best BotMove
rankedSearchActions(result); // best-first fallback order for runBotStep's `decide`
```

- Transitions run through `applyMove`, so search follows the same rules, `waitFor` interrupts, eliminations, and `endIf` as a live match. Finished matches score via `resultValue` (win 1 / draw 0.5 / loss 0, rankings interpolated; each player in `winners` scores a win). Pass `terminal` to customise this.
- **No peeking:** `reseed` (default on) draws a fresh engine RNG cursor for every move, so dice and shuffles are *sampled*, not read from the match's real future stream. The model reports which transitions actually drew randomness (`model.sampled`), so Expectimax only branches on real chance events.
- **Hidden info:** `determinize` samples a plausible full state for the observer on every iteration/rollout. Client-side bots can rebuild a match from a projected view with `matchFromView(game, view, { state, config })`.

### Algorithms

| Function | What it does | Key options |
| :--- | :--- | :--- |
| `flatMonteCarlo` | Scores each root action by averaging playout results (UCB1 or round-robin over root actions) | `selection`, `rolloutDepth`, `policy` |
| `expectimax` | Depth-limited max/min/expectation search with iterative deepening, returning the deepest completed depth | `depth`, `opponents: 'paranoid' \| 'average'`, `chanceSamples`, `determinizations` |
| `mcts` | Open-loop UCT with max-n backups, so every opponent plays for itself (ISMCTS availability counts under `determinize`) | `exploration`, `maxTreeDepth`, `finalSelection: 'robust' \| 'max'` |

All three accept `budget: { iterations?, nodes?, timeMs? }` (whichever limit is hit first) and a seed or PRNG. With iteration/node budgets the results are fully reproducible.

`greedyPolicy(score, epsilon)` turns a cheap 1-ply heuristic (often an existing `ActionUtility.utility`) into a rollout policy. This usually improves playouts more than adding iterations.

### Custom models

Any simulator can implement `ForwardModel<TState, TAction>` (`actor`, `actions`, `apply`, `evaluate`, plus optional `outcomes` for exact chance distributions, `determinize`, `sampled`, `key`). Use this for bespoke fast simulators, or for exact dice tables in Expectimax:

```ts
outcomes: (state, action) =>
	action.move === 'attack' ? battleOddsTable(state, action) : undefined,
```
