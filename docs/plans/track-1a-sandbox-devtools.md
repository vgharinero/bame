# Track 1A — Replay, Sandbox & Devtools Core (+ Midgatan migration)

> **Implementation agent:** this file is self-contained. You do not need to read the other tracks in `BACKLOG.md`.
> Phase **1B** (the `<bame-devtools>` Web Component UI and the deletion of Midgatan's drawer/preview UI) is **out of scope** and will be planned in a separate discussion. Do not build any UI here.

Repos:
- `/workspaces/bame` — the engine monorepo (pnpm workspace, Biome, Vitest, TypeScript).
- `/workspaces/clans-of-midgatan` — the first consumer; links bame packages via `link:../bame/packages/...`.

---

## 1. Goal

Replace Midgatan's bespoke engine sandbox (`src/game/engine/sandbox/*`, ~877 lines, 13 alias moves) with game-agnostic building blocks that serve **any** game (Risk, Monopoly, Cascadia, Brass, Catan-likes, tic-tac-toe):

| Capability | Lives in | Who uses it |
|---|---|---|
| Game extension primitive (`extendGame`), free moves, `restoreMatch` | `@bame/core` | sandbox, future tutorial/puzzle modes |
| Timeline/time-travel, fork, snapshots, diff, scenarios | `@bame/core/replay` (new subpath) | devtools, player-facing replay viewers, bug reports, tests, tutorials |
| Replay-consistency check | `@bame/core/testing` | tests, devtools |
| `targetField`, `applyLiveSettings` | `@bame/core/patterns` | sandbox actions, normal game actions, live settings |
| Sandbox wrapper (edits, pause, seats, plugins) | `@bame/sandbox` (new package) | dev tooling, player creative mode, analysis boards, online playtesting |
| Devtools UI state + network simulation | `@bame/devtools` (new package) | developers only — never shipped |

## 2. Decisions (with justification)

Each decision was agreed with the user. Keep them; if one turns out to be infeasible, stop and report rather than silently changing it.

**D1 — Three layers, split by "where does it belong", not by "who asked for it".**
Rule of thumb: *if it must be in the match history, it is sandbox; if it should vanish when the tab closes, it is devtools; if it is a fact about any match, it is core/replay.*
- A forced dice roll is a sandbox edit (a replay must reproduce it).
- A simulated disconnect is devtools (no replay should contain it).
- "State at move 120" is core/replay (a player replay viewer needs it with no dev tooling present).

**D2 — `@bame/devtools` holds logic, but never game logic.** It owns the UI state store and dev-only client-side simulation (latency, failed saves, fake presence). Example: Midgatan's `OnlinePreviewTool` fakes `OnlineUiState` inside React today; the generic replacement is `withNetworkSimulation(runtime, store)`.

**D3 — `extendGame` lives in core.** Sandbox needs a way to layer state/moves/checks/view/turn rules onto an existing `Game`; a future tutorial ("only allow `attack alaska→kamchatka`") or puzzle ("win in 3 moves") needs exactly the same. Building it once in core avoids a copy-paste sandbox later.

**D4 — Replay/snapshots/scenarios live in `@bame/core/replay`.** Core already owns `history`, `seed` and `replayMatch`/`undoMove`. A snapshot is a *recorded* history; a scenario is an *authored* history — same concept, same place. Keep the core main entry lean by using a subpath.

**D5 — Single transport move `sandboxEdit(id, payload)`.** Built-in ids are `sandbox:*`; plugin ids are `<namespace>:<name>`. Midgatan's 13 alias moves (`sandboxRollDice`, `sandboxPhase`, …) are deleted. Fewer moves, one validation path, typed `moves.sandboxEdit(...)` instead of `moves['sandbox:pause']`.

**D6 — The wrapper changes no rules by default.** Today Midgatan's sandbox always sets `movesPerTurn: MAX_SAFE_INTEGER` and `allowOutOfTurn: true`. Devtools must be attachable to a *normal* dev match without making it play differently from production, so rule relaxations are runtime toggles (plugin `options`), default off. Only `sandboxEdit` itself bypasses turn rules (via D7). Midgatan's sandbox preset turns its relaxations on in `setup`, preserving current behavior.

**D7 — Edits are "free moves".** Core's runner increments `turn.movesMade` and may end the turn for any in-turn move; `keepTurn()` prevents the end but still increments `movesMade`. In a Risk-like game with `movesPerTurn: 3`, an edit would eat one of the player's moves. Add `turn.freeMoves?: readonly MoveName[]` to core: such moves are allowed out of turn, never increment `movesMade`, and never end the turn unless they return an explicit `endTurn` directive (needed by `sandbox:takeTurn`).

**D8 — Multi-human-safe sandbox state.** Even though online sandbox is not built now, the data shape must not block it:
- `controlled: string[]` (not a single `controlledPlayerId`): pause blocks every seat *not* in the list. Local solo `['p1']`, hot-seat `['p1','p2']`, online = connected humans.
- `editors: string[] | 'all'`: who may call `sandboxEdit`. Local `'all'`, online host-only.
- Actions that target a player take an explicit `playerId` field defaulting to the caller (Midgatan's engine edits currently apply to `ctx.player`; online the host edits *p2's* hand).
- Motivating example: reproducing Midgatan's "steal race-condition with multiple players" needs two real clients on a server running a sandbox game.

**D9 — Plugins extend `state.sandbox` flat (option A).** Built-ins own `paused`, `controlled`, `editors`, `stepBudget`. Plugin `options` (declared with `defineSettings`) are stored as siblings, e.g. `state.sandbox.unlimitedResources`. A name collision with a built-in key (or between composed plugins) throws at game creation. Keeps Midgatan tests (`sim.state.sandbox.unlimitedResources = false`) unchanged.

**D10 — `sandbox:step` uses a one-move allowance.** Stepping a paused bot today records 3 history entries (unpause → bot move → re-pause) and races with in-flight bot moves. Instead `sandbox:step` sets `stepBudget = 1`; the next move by a non-controlled seat consumes it.

**D11 — Plugins gated per config at setup, actions filtered per state, composed per module.**
- Every plugin is known statically (modules are bundled code) and has an `id` plus optional `when?: (input: { config, players }) => boolean` (Seafarers cloth, Cascadia landmarks, Brass variants only exist with that module enabled).
- `when` is evaluated **once, in setup** — the only hook that sees `config` everywhere. The enabled plugin ids are stored in `state.sandbox.plugins` (e.g. `['base', 'seafarers']`). Every later consumer — `checkMove`, `validateArgs`, the move, view hooks, `listSandboxActions`, replay, servers — reads that list from state; plugins not listed don't exist for that match.
- Why: core's `checkMove(view, …)` receives a `MatchView`, which has **no `config`**; a `(config) => actions` resolver could not be evaluated there. (Midgatan hides this today by binding its rule kit onto state via `bindKit`/`contentFor`; bame can't assume that.) Midgatan already forbids changing module selection mid-match (`Module selection requires a new match` in `configuration/update.ts`), so setup-time gating is safe. Anything that can change mid-match (e.g. `live`-scoped module settings) uses `available(view)` instead.
- `available(view)` / `canPerform(view, payload)` for state-dependent availability ("set cloth" only during a cloth voyage).
- `composeSandboxPlugins(...plugins)` lets each expansion contribute its own plugin; ids must be namespaced and unique.
- Example: curated player creative mode = `createSandboxGame(risk, creative)`; dev = `createSandboxGame(risk, composeSandboxPlugins(creative, debug))`.

**D11b — No overlap with core modules (`@bame/core/patterns`, Track 3).** Module selection, dependency order, incompatibilities and module settings stay in `configureModules`; catalog merging stays in `compileCatalog`. `@bame/sandbox` never resolves modules itself:
- What a module contributes to the sandbox is declared in the **game's** module manifest (Midgatan: `sandbox?: SandboxPlugin` in `engine/extensions/types.ts`). Do **not** add a `sandbox` field to core's `ConfigurableModule` — core must not depend on sandbox.
- The game passes **all** module plugins to `composeSandboxPlugins` in its module dependency (topological) order, each with a `when` that checks the module is enabled — it can reuse `configureModules` inside `when` or read `config.modules`; composed hooks run in argument order, so dependent modules (e.g. Seafarers `reset`) run after the base.
- Module rule hooks (`hooks.afterAction`, `beforeRoll`, …) compose rules *inside* a game; `extendGame` hooks wrap a finished game *from outside*. They are separate layers — don't merge or route one through the other.
- Midgatan's hand-rolled `kit.sandboxActions` collection in `engine/extensions/compose.ts` (the `sandbox` flag of its `compileCatalog` wrapper) is deleted, not ported.

**D12 — Payload fields use core field builders.** `numberField`, `choiceField`, `booleanField`, `textField`, `listField` (already in `@bame/core/patterns`) give validation *and* UI metadata from one definition — replacing Midgatan's duplicated Valibot `schema` + `interaction.fields`. Any Standard Schema is accepted as an escape hatch (fields then optional). New `targetField(kind)` goes into `@bame/core/patterns` (not sandbox) because normal game actions need board picking too; devtools/UI never interpret `kind` (`'territory' | 'hex' | 'space' | ...` is game-defined).

**D13 — Generic lifecycle hooks only.** No Catan concepts. Actions may carry a free-form `reset?: string` tag that devtools never interprets; it is passed to hooks. Midgatan's clear-interrupts → execute → module reset → beginTurn → checkVictory → refill → updateStandings pipeline becomes Midgatan code inside these hooks.

**D14 — Labels are `string | MessageReference`** (core already has `MessageReference`/`resolveMessage`). Midgatan's labels are i18n keys.

**D15 — Time travel is pure and storage-agnostic.** `createTimeline(game, match)` works on any `Match` (sandbox or not). Scrubbing is read-only; forking is a separate pure `forkMatch` returning a new `Match`; persisting it is the host's job. Clients never see `seed`/`history` online, so time travel is local/server-side only (online is out of scope).

**D16 — Snapshots contain both log and raw state.** Import replays the log first (exact, tiny); if replay fails (rules changed, move now invalid) it falls back to raw state via `restoreMatch`.

**D17 — Midgatan's sandbox mode becomes dev-only.** Everything in it (forced dice, phase jumps, preview galleries) is a development tool. Hide the `sandbox` lobby mode unless `import.meta.env.DEV`. A future player-facing creative mode would be a separate Midgatan UI over the same `@bame/sandbox` with a curated plugin — no engine change needed.

**D18 — Midgatan keeps its drawer in 1A, rewired.** `src/components/sandbox/*` and the 5 preview props in `MatchArena` stay untouched in 1A except for switching move calls to `sandboxEdit`. Deletion happens in 1B, so the sandbox mode keeps working between phases.

**Deliberately cut from 1A:** auto-playback (`playing`/`speedMs`) in the devtools store (UI concern, 1B); a typed overrides schema (store holds a plain map; 1B decides keys); online sandbox UI/server work; scenario fast-forward via bots (see §8).

---

## 3. Public API (target shapes — adjust names only with good reason)

### 3.1 `@bame/core` (main entry)

```ts
// Layer additions onto an existing game. The result is a normal Game.
export function extendGame<TState, TMoves, TConfig, TView, TExt extends GameExtension<...>>(
  game: Game<TState, TMoves, TConfig, TView>,
  extension: TExt,
): Game<ExtendedState, TMoves & ExtMoves, TConfig, ExtendedView>;

interface GameExtension<...> {
  name?: string;                                    // suffix for game.name / diagnostics
  setup?(ctx: SetupContext<TConfig>, state: TState): ExtendedState;   // runs after base setup
  moves?: Record<string, MoveFn> | ((base: TMoves) => Record<string, MoveFn>); // add or override (override gets the base fn)
  validateArgs?(move, args, next): ErrorInput | undefined;            // middleware; `next` = base
  checkMove?(view, move, args, next): MoveCheck;                      // middleware
  beforeMove?(ctx, move, args): InvalidMove | void;                   // runs for every move (base + ext)
  afterMove?(ctx, move, args, outcome): void;                         // only after a valid move
  view?: { before?(state): state; after?(view, ctx): ExtendedView };  // pre-transform state, post-transform view
  endIf?(ctx, next): GameResult | undefined;                          // middleware
  turn?: Partial<TurnOptions> & { freeMoves?: string[] };             // merged with base turn options
}

// New TurnOptions field (D7)
interface TurnOptions { freeMoves?: readonly TMoveNames[] }

// Rebuild a Match from raw data without replaying (D16)
export function restoreMatch(game, snapshot: {
  id?, players, config, seed, rngState, state, turn, status?, result?, history?
}): Match;
```

Notes:
- `extendGame` must preserve `rulesVersion`/`randomProvider` semantics; derive `rulesVersion` as `${base}+${extension.name}` only if needed for replay compatibility — decide and document.
- Validate that the extended state/view stay JSON objects; throw a clear error if a base game's `TView` is not an object and the extension adds view fields.
- `checkMove` and `validateArgs` middleware must work when the base game defines neither.

### 3.2 `@bame/core/replay` (new subpath; add to `packages/core/package.json` exports)

```ts
export function createTimeline(game, match, opts?: { checkpointEvery?: number /* default 25 */ }): Timeline;
interface Timeline {
  readonly length: number;                 // history.length
  at(step: number): Match;                 // replays from nearest cached checkpoint
  state(step: number): unknown;
  diff(a: number, b: number): StateDiff[];
  readonly broken: { step: number; error: string }[];   // marks steps that no longer replay, never throws
}
export function forkMatch(game, match, step: number): Match;   // history truncated at `step`, new version

export interface MatchSnapshot {           // versioned JSON
  format: 'bame.snapshot'; version: 1;
  game: string; rulesVersion: string; randomProviderId: string;
  players; config; seed; history;          // log part
  state; turn; rngState; status; result?;  // raw part
  meta?: { label?: string; createdAt: number; step?: number };
}
export function exportSnapshot(game, match, meta?): MatchSnapshot;
export function importSnapshot(game, snapshot): { match: Match; via: 'replay' | 'state'; error?: string };

export interface StateDiff { path: (string | number)[]; op: 'add' | 'remove' | 'replace'; before?: unknown; after?: unknown }
export function diffState(a: unknown, b: unknown, opts?: { ignore?: (string | RegExp)[] }): StateDiff[];

export function defineScenario(game, def: {
  id: string; label: string | MessageReference;
  players: string[]; config?; seed?: string;
  script: ScenarioStep[];                  // [playerId?, move, ...args] tuples; sandboxEdit is just a move
});
export function runScenario(scenario, opts?: { seed?: string }): Match;   // throws with step index on failure
```

`diffState` must be deterministic in path order, handle arrays by index, and treat `undefined` vs missing consistently.

### 3.3 `@bame/core/testing`

```ts
export function checkReplayConsistency(game, match): { ok: true } | { ok: false; step: number; diff: StateDiff[] };
```
Replays the history twice (or once against stored per-step hashes if available) and reports the first divergent step. Example: a `Math.random()` inside `attack()`.

### 3.4 `@bame/core/patterns`

```ts
export function targetField(kind: string, opts?: { multiple?: boolean }): SettingInput;  // id string(s); metadata { type: 'target', target: kind }
export function applyLiveSettings(bundle: SettingsBundle, current, patch):
  { ok: true; value } | { ok: false; error: ErrorInput };   // validates patch, only `scope: 'live'` fields, atomic
```
Extract the *generic* part of Midgatan's `src/game/engine/configuration/update.ts` (validate patch, reject setup-only fields atomically). Midgatan-specific rules (definitions overrides, rule kit rebuild) stay in Midgatan.

### 3.5 `@bame/sandbox` (new package `packages/sandbox`)

```ts
export function defineSandboxAction<TFields>(def: {
  id: string;                              // '<namespace>:<name>'
  label: string | MessageReference;
  description?: string | MessageReference;
  behavior?: 'stay-open' | 'pick-on-board' | 'collapse-preview' | 'timeline' | 'override';
  continuous?: boolean;                    // for pick-on-board
  fields: TFields | StandardSchema;        // core field builders (D12)
  reset?: string;                          // free-form tag (D13)
  undo?: 'checkpoint';                     // capture a checkpoint before executing; default clears it
  available?(view): true | false | ErrorInput;
  canPerform?(view, payload): true | false | ErrorInput;
  execute(ctx: SandboxContext, payload): void | InvalidMove | TurnDirective;
  audience?: string[];                     // optional free-form tags (e.g. 'creative', 'debug'); not interpreted
}): SandboxAction;

export function defineSandboxPlugin<TState, TConfig>(def: {
  options?: SettingsBundle;                // runtime toggles stored flat on state.sandbox (D9)
  setup?(ctx, state): void;                // quick start; may set options on
  id: string;                              // unique; stored in state.sandbox.plugins when enabled
  when?(input: { config; players }): boolean;   // evaluated once in setup (D11)
  actions?: SandboxAction[];
  beforeEdit?(ctx, action): void;
  afterEdit?(ctx, action): void;
  afterMove?(ctx, move, args): void;       // e.g. refill unlimited resources
  moves?: (base) => Record<string, MoveFn>;            // override base moves (e.g. build with freeBuild)
  checkMove?(view, move, args, next): MoveCheck;        // e.g. free placement
  view?: { before?(state): state; after?(view, ctx): view };   // e.g. award holder overrides
  endIf?: 'normal' | 'never' | ((ctx, next) => GameResult | undefined);
  configure?(ctx, patch): void | InvalidMove;          // implementation of sandbox:configure (often via applyLiveSettings)
}): SandboxPlugin;

export function composeSandboxPlugins(...plugins: SandboxPlugin[]): SandboxPlugin;  // throws on duplicate plugin ids, action ids, option keys; hooks of enabled plugins run in argument order
export function createSandboxGame(game, plugin, opts?: { defaults?: Partial<SandboxCoreState> }): Game; // built on extendGame
export function listSandboxActions(game, view): SandboxActionDescriptor[];  // plain data: id, label, behavior, fields metadata, available
export function isSandboxState(state): state is { sandbox: SandboxCoreState };
```

State slice:
```ts
interface SandboxCoreState {
  paused: boolean;          // default false (D6)
  controlled: string[];     // default [first player]
  editors: string[] | 'all';// default 'all'
  stepBudget: number;       // default 0
  plugins: string[];        // enabled plugin ids, fixed at setup (D11)
  // + plugin option values, flat (D9)
}
```

Built-in action ids (all via `sandboxEdit`):
| id | payload | effect |
|---|---|---|
| `sandbox:pause` | `{ paused }` | toggle pause |
| `sandbox:control` | `{ playerIds }` | set `controlled` |
| `sandbox:takeTurn` | `{ playerId }` | end current turn handing it to `playerId`; adds them to `controlled` if missing |
| `sandbox:step` | `{}` | `stepBudget = 1` (D10) |
| `sandbox:option` | `{ key, value }` | set a plugin option (validated by its field) |
| `sandbox:configure` | `patch` | delegates to `plugin.configure`; denied if absent |

Semantics:
- `sandboxEdit` is a free move (D7). The `editors` check, action lookup, payload validation, `available`/`canPerform` all run in `validateArgs`/`checkMove` **and** again in the move (server-authoritative).
- Pause: when `paused`, any non-`sandboxEdit` move by a seat not in `controlled` is denied (`checkMove`) and rejected (`beforeMove`, error code `SANDBOX_PAUSED`) unless `stepBudget > 0`, which it decrements.
- Edit pipeline: validate → `undo` policy (capture or clear checkpoint using core checkpoint helpers; must be a no-op for games that don't use checkpoint undo — verify) → `beforeEdit` → `execute` → if invalid, abort with no state change → `afterEdit` → default `keepTurn()` unless the action returned a directive.
- `canPerform`/`available` receive the caller's **sandbox view** (base view + `view` hooks + `sandbox` slice).
- Error codes: add `SANDBOX_PAUSED`, `SANDBOX_FORBIDDEN`, `SANDBOX_UNKNOWN_ACTION`, `SANDBOX_INVALID_PAYLOAD`; follow core's existing error-code conventions/tests.

### 3.6 `@bame/devtools` (new package `packages/devtools`)

```ts
export function createDevtoolsStore(opts?: { storage?: Pick<Storage, 'getItem' | 'setItem'>; key?: string }): DevtoolsStore;
interface DevtoolsSnapshot {
  panelMode: 'minimized' | 'open' | 'picking' | 'scrubbing';
  corner: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';   // persisted via storage
  activeTool: string | null;           // action id being picked on board
  overrides: Record<string, unknown>;  // plain map; keys are 1B's business
  timeline: { index: number | null; length: number };   // null = live
  busy: boolean;                       // derived: picking || scrubbing || any busy source
  busySources: string[];
}
interface DevtoolsStore {
  getSnapshot(): DevtoolsSnapshot; subscribe(listener: (s: DevtoolsSnapshot) => void): () => void; destroy(): void;
  open(): void; minimize(): void; setCorner(c): void;
  pick(actionId: string): void; endPick(): void;
  scrub(index: number, length: number): void; returnToLive(): void;
  setBusy(source: string, busy: boolean): void;          // multi-source; arena animations + devtools don't clobber
  setOverride(key: string, value: unknown): void; clearOverride(key: string): void; resetOverrides(): void;
}

export function withNetworkSimulation(runtime: BameRuntime, store: DevtoolsStore): BameRuntime;
// reads overrides 'network.latencyMs', 'network.failNext' (count), 'network.offline', 'presence.<playerId>'
```
- Store contract mirrors other bame stores structurally (`getSnapshot` + `subscribe`); **no dependency on `@bame/vanilla`**.
- `busy` is meant to feed `createBotTurnController({ enabled })` in `@bame/vanilla` (document this in the README; don't add the dependency).
- No DOM access except the optional injected `storage`. Package must be framework-free.
- Dependencies: `@bame/core` only (and `@bame/sandbox` only if genuinely required — prefer not).

---

## 4. Implementation order (bame)

Each step ends green (`pnpm check && pnpm typecheck && pnpm test` in `/workspaces/bame`).

1. **Core: `turn.freeMoves`** in `engine/types.ts` + `engine/runner.ts` (allowed out of turn; no `movesMade` increment; no auto end; explicit `endTurn` still honored; `canMove`/`validateMove` consistent). Tests in `engine/turn.test.ts`.
2. **Core: `extendGame`** (`engine/extend-game.ts`, exported from main). Tests: add state + move to tic-tac-toe; checkMove/validateArgs middleware with and without base hooks; move override receives base; `beforeMove` rejection; `afterMove` runs only on success; view before/after; endIf middleware; turn merge.
3. **Core: `restoreMatch`** + tests (round-trip with `createMatch`; subsequent moves deterministic vs. the original).
4. **Core: `@bame/core/replay`** — `diffState`, `createTimeline` (checkpoint cache; `broken` steps), `forkMatch`, `exportSnapshot`/`importSnapshot` (replay path + state fallback after `rulesVersion` change), `defineScenario`/`runScenario`. Add subpath export + `src/replay/index.ts`. Tests with tic-tac-toe and a long synthetic game (≥200 moves) asserting checkpointed `at()` equals full replay.
5. **Core: `checkReplayConsistency`** (originally `checkDeterminism`) in `testing/replay-consistency.ts` + test with a deliberately non-deterministic move.
6. **Core patterns: `targetField`, `applyLiveSettings`** + tests.
7. **`packages/sandbox`** (register it in `pnpm-workspace.yaml` first, see step 9): copy package scaffolding from `packages/bot` (package.json, tsconfig, README). Implement §3.5 on top of `extendGame`. Tests: built-in actions; pause/step budget; `controlled` with 2 humans; `editors` denial; free-move turn accounting with `movesPerTurn: 3`; option collision throws; plugin composition + duplicate ids; plugin `when` gating stored in `state.sandbox.plugins` and honored by `checkMove`/`listSandboxActions` (which only see a `MatchView` without config); `available`/`canPerform`; undo policy; `endIf: 'never'`; replaying a sandbox match via `replayMatch` reproduces edits; scenario using `sandboxEdit`.
8. **`packages/devtools`**: scaffolding; `createDevtoolsStore` + `withNetworkSimulation`. Tests: mode transitions, busy derivation from multiple sources, corner persistence with fake storage, override map, latency/failNext/offline/presence simulation against an in-memory runtime.
9. Add `packages/sandbox` and `packages/devtools` to `pnpm-workspace.yaml` (entries are explicit, not a `packages/*` glob), the root README package list, and a short README per package with the Risk-style example from §7.
10. `pnpm build:all` must pass.

## 5. Midgatan migration (`/workspaces/clans-of-midgatan`)

Prereq: build bame (`pnpm --dir ../bame build:all`), add `"@bame/sandbox": "link:../bame/packages/sandbox"` (and `@bame/devtools` only if used in 1A — it probably isn't), `pnpm install`.

1. **Plugin**: create `src/game/engine/sandbox/plugin.ts` exporting `midgatanSandboxPlugin(services)` built with `defineSandboxPlugin`:
   - `options`: `unlimitedResources`, `freeBuild` (booleans), plus `awardHolders` as plugin-owned state (not a toggle). Preset in `setup` turns `paused`, `unlimitedResources`, `freeBuild` on (preserves today's UX).
   - `setup`: current quick-start draft from `setup.ts` (random legal placements, bank size, starting resources, module `sandbox.setup`, refill).
   - `actions`: today's engine actions from `moves.ts` (roll, phase, resource(s), card(s), erase, award) as `defineSandboxAction` with core field builders, ids renamed `midgatan:*`, explicit `playerId` field where they target a player (D8). Built-ins replace `engine:sandbox-option|control|turn|configure`.
   - Each module's `sandbox` contribution becomes a plugin with `id: module.id` and `when` = module enabled (D11); compose base + all module plugins in module dependency order. Seafarers `set-cloth` migrates to field builders.
   - `beforeEdit` = `clearInterrupts` when `action.reset` set; `afterEdit` = module `reset` hooks + `beginTurn` handling + `checkVictory(…, false)` + `refill` + `updateStandings`.
   - `afterMove` = `refill` (replaces the `play()` wrapper).
   - `moves` override `build` with `freePlacement: state.sandbox.freeBuild`; `checkMove` middleware passes `{ freePlacement }`.
   - `view.before` = award-holder override (from `view.ts`).
   - `configure` = existing `updateConfiguration` (optionally on top of `applyLiveSettings`).
   - `endIf: 'normal'` reading `state.result` as today.
2. **Game**: `createSandbox` becomes `createSandboxGame(midgatanBaseGame(options), midgatanSandboxPlugin(...))`. Keep the existing `src/game/sandbox/index.ts` `createSandboxGame(options)` wrapper signature so test harnesses stay unchanged. Turn relaxations (`movesPerTurn`, `allowOutOfTurn: true`) must become plugin behavior that only applies while the sandbox preset is on — verify the existing sandbox tests for the expected behavior.
3. **Remove**: the 13 alias moves, `checkEdit`/`edit`/`command`/aliases from `moves.ts`, `sandbox: true` from `createAdapter`/`compileCatalog`, `kit.sandboxActions` in `content.ts`, `types.ts` types replaced by `@bame/sandbox` types (keep `isSandbox` as a re-export or alias of `isSandboxState` if widely used). Module manifest `sandbox?: SandboxContribution` becomes a plugin-shaped contribution.
4. **State rename**: `sandbox.controlledPlayerId` → `sandbox.controlled: string[]`. Update `SandboxMatchSession.tsx` (`nextBot`, `stepAi` now uses `sandbox:step` instead of unpause/re-pause), `useBotTurn` gating, `engine/bot/decisions.ts`, `extended/sandbox/reset.ts` (`primaryPlayer` from `controlled[0]`).
5. **Drawer rewire (D18)**: in `src/components/sandbox/SandboxTools.tsx` and `SandboxMatchSession.tsx`, replace every `moves.sandboxX(...)` with `moves.sandboxEdit(id, payload)`. Do **not** delete or redesign UI; do not remove the 5 preview props from `MatchArena`.
6. **Dev-only mode (D17)**: filter `'sandbox'` from `LobbyModeToggle`'s `MODES` unless `import.meta.env.DEV`; guard `AppFlow` so a sandbox session can't be created in production. Ensure tests still cover the mode (Vitest runs with `DEV=true`).
7. **Tests** (measured impact):
   - Rewrite: `src/game/tests/sandbox-contract.test.ts` (464 lines), `sandbox-lifecycle.test.ts` (125), `sandbox-awards.test.ts` (59).
   - Mechanical (1–6 lines each, mostly `sim.move('a','sandboxConfigure',p)` → `sim.move('a','sandboxEdit','sandbox:configure',p)`, `sandboxRollDice`/`sandboxAward` → `sandboxEdit`): `mode-building`, `placement-availability`, `threat-contract`, `error-codes`, `authoring`, `extended/tests/extended`, `seafarers/tests/seafarers-settings`, `configuration-settings`, `components/watchtower`, `extension-contract`, `bame-contract`, `components/sandbox/SandboxTools.test.tsx`, `components/session/SandboxMatchSession.test.tsx`, `components/configuration/SharedSettings.test.tsx`.
   - Do **not** convert harness-style tests to `defineScenario` in 1A (scope creep); note candidates in the summary.
8. **Docs**: update `src/game/README.md` sandbox sections (move names, plugin location).
9. `scripts/check-architecture.mjs` must still pass; adjust rules only if a new import path is legitimately required.

## 6. Verification (all must pass)

```bash
cd /workspaces/bame && pnpm check && pnpm build:all && pnpm typecheck && pnpm test
cd /workspaces/clans-of-midgatan && pnpm check && pnpm test && pnpm build
```
Report exact failures if anything can't be made green. Do not commit unless the user asks.

## 7. Reference example (for READMEs and as an API sanity check)

```ts
// risk/sandbox.ts
import { numberField, choiceField, targetField } from '@bame/core/patterns';
import { defineSandboxPlugin, defineSandboxAction, createSandboxGame, composeSandboxPlugins } from '@bame/sandbox';

export const riskSandbox = defineSandboxPlugin<RiskState>({
  id: 'risk',
  setup(ctx, state) { /* skip territory draft */ },
  actions: [
    defineSandboxAction({
      id: 'risk:set-armies', label: 'Set armies', behavior: 'pick-on-board',
      fields: { territory: targetField('territory'), armies: numberField({ min: 1, max: 99, default: 10 }) },
      execute(ctx, { territory, armies }) { ctx.state.territories[territory].armies = armies; },
    }),
    defineSandboxAction({
      id: 'risk:set-phase', label: 'Jump to phase', reset: 'phase',
      fields: { phase: choiceField({ options: ['reinforce', 'attack', 'fortify'] }) },
      execute(ctx, { phase }) { ctx.state.phase = phase; },
    }),
  ],
  beforeEdit(ctx, action) { if (action.reset) ctx.state.pendingAttack = null; },
  afterEdit(ctx) { ctx.state.continentBonus = computeBonuses(ctx.state); },
});
const capitals = defineSandboxPlugin<RiskState>({ id: 'capitals', when: ({ config }) => !!config.capitals, actions: [setCapital] });

export const riskSandboxGame = createSandboxGame(risk, composeSandboxPlugins(riskSandbox, capitals));

await moves.sandboxEdit('risk:set-armies', { territory: 'alaska', armies: 40 });
await moves.sandboxEdit('sandbox:pause', { paused: true });
await moves.sandboxEdit('sandbox:step', {});

// core/replay
const lateGame = defineScenario(riskSandboxGame, { id: 'late-3p', label: 'Late game', players: ['p1','p2','p3'],
  script: [['p1', 'sandboxEdit', 'risk:set-armies', { territory: 'alaska', armies: 40 }], ['p1', 'attack', 'alaska', 'kamchatka']] });
const m = runScenario(lateGame, { seed: 'bug-142' });
const tl = createTimeline(riskSandboxGame, m); tl.at(1); tl.diff(0, 1);
const json = exportSnapshot(riskSandboxGame, m); importSnapshot(riskSandboxGame, json);
checkReplayConsistency(riskSandboxGame, m);

// devtools
const ui = createDevtoolsStore({ storage: localStorage });
ui.pick('risk:set-armies'); ui.setBusy('arena-animation', true); ui.setOverride('presence.p2', 'offline');
```

## 8. Out of scope / later

- **1B**: `<bame-devtools>` Shadow-DOM element, auto-playback, typed override keys, deleting `src/components/sandbox/*` and the 5 `*Preview` props in `MatchArena.tsx`/`SandboxMatchSession.tsx`, deciding which preview galleries survive (via a `scenarios` slot). Separate discussion.
- Online sandbox (server-hosted sandbox matches, host-only editors UI, server-side time travel).
- Player-facing creative mode / tutorial / puzzle packages (enabled by `extendGame` + scenarios; not built).
- Scenario fast-forward step `['auto', { until, policy }]` using `@bame/bot` policies (needs legal-move enumeration).
- Converting Midgatan's harness-style tests to `defineScenario`.

## Implementation notes (post-1A)

- **Core layout cleanup:** `@bame/core/testing` is now `src/testing/` (`index.ts`, `simulate.ts`, `replay-consistency.ts`, `contract.ts`); `checkDeterminism`/`DeterminismReport` were renamed `checkReplayConsistency`/`ReplayConsistencyReport`. The old `src/determinism/` folder (seeded RNG + turn timer) moved to `engine/rng.ts` and `engine/turn-timer.ts`; root exports are unchanged.
- **Sandbox typing:** plugins carry phantom state/config/view/options types (kept by composition); `createSandboxGame` rejects mismatching plugins at compile time (`SandboxPluginCompatibility`), and `moves` overrides receive a typed sandbox context. The internal `extendGame` call works on an erased game type by design; the public API is fully typed.
- **Product direction for Midgatan (beyond 1B):** the lobby will offer *online / local / creative*. Creative is a player-facing mode over `@bame/sandbox` with a curated plugin (not dev-gated). `@bame/devtools` (timeline, network simulation, previews) attaches to **any** mode in non-production builds. 1A's dev-only `sandbox` lobby mode is the stepping stone: plan 1B so the devtools panel does not depend on being in sandbox mode, and keep dev tooling out of sandbox rules.

