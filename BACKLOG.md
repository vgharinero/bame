# Bame Package Backlog

Independent workstreams ready to pick up **one topic per fresh agent/run**. Each track lists its concrete goal, existing code in `/workspaces/clans-of-midgatan/src` to use as reference/inspiration (not blind copy-paste), deliverables, and guardrails.

---

## Track 1: `@bame/devtools` (+ Rework Midgatan Sandbox)
**Goal:** Build a game-agnostic, cleanly architected devtools/sandbox package replacing Midgatan's coupled ~5,145-line bespoke sandbox (`877` engine + `4,268` UI + `578` CSS).

- **Reference in `clans-of-midgatan`:**
  - Engine sandbox: `src/game/engine/sandbox/{game.ts,moves.ts,setup.ts,reset.ts,view.ts,types.ts,settings.ts}` and module hooks in `src/game/modules/{extended,seafarers}/sandbox/*`
  - UI & previews: `src/components/session/SandboxMatchSession.tsx`, `src/components/sandbox/{SandboxTools.tsx,OnlinePreviewTool.tsx,DicePreviewTool.tsx,HudPreviewTool.tsx,DialogsPreviewTool.tsx,CardsPreviewTool.tsx,PhasePreviewTool.tsx,StealPreviewTool.tsx}`
- **Deliverables (`packages/devtools`):**
  1. **Headless engine wrapper (`createSandboxGame(game, plugin)`):**
     - Injects a generic `sandbox` state slice (`paused`, `controlledPlayerId`), pause-aware `checkMove`, and generic moves (`sandbox:pause`, `sandbox:controlSeat`, `sandbox:takeTurn`, `sandbox:step`, `sandbox:edit(id, payload)`, `sandbox:configure`).
     - Clean plugin interface (`quickStart`, `onReset(ctx, reason)`, schema-driven `actions[]`, `applyViewOverrides`) instead of hardcoded game moves/settings.
  2. **Deterministic replay, snapshots & state diff (missing in Midgatan):**
     - Move-log / seed time-travel scrubber (`Setup -> Move #N`), state-diff inspector, and JSON scenario snapshot import/export so any game (Risk, Monopoly, Cascadia, Brass) can jump straight to mid/late-game repros.
  3. **React inspector shell (`@bame/devtools/react`):**
     - Floating draggable/pinnable/collapsible `<DevtoolsPanel>` + single `DevtoolsProvider` override/busy registry (eliminating multi-prop `*Preview` and `*Busy` plumbing in `MatchArena`).
     - Built-in generic tabs: **Timeline/Diff** (replay + snapshots), **Table** (seat switch, `takeTurn`, AI pause + `Step AI`), **Actions & Rules** (schema-driven form renderer for plugin actions + live rules), **Network/Presence** (from `OnlinePreviewTool`: simulated reconnect/saving/error + per-seat `online`/`away`/`offline`), and an optional **Scenarios** slot + timeline seek slider for game-registered preview fixtures.
  4. **Midgatan sandbox rework (follow-up or second phase of this track):**
     - Strip Midgatan's 5 `*Preview` override props out of `MatchArena.tsx` / `SandboxMatchSession.tsx`, replace `src/game/engine/sandbox/*` and `src/components/sandbox/SandboxTools.tsx` with `@bame/devtools`, keeping only Catan fixtures (`HudPreviewTool`, `DialogsPreviewTool`, `StealPreviewTool`, etc.) registered as game plugins/scenarios.
- **Guardrails:** Keep `@bame/devtools` optional/dev-only (zero runtime cost in production builds); never bake Catan concepts (`resources`, `awards`, `dice`, `robber`) into `@bame/devtools`.

---

## Track 2: `@bame/bot` (Utility AI + Budgeted Search & Rollouts)
**Goal:** Provide a domain-agnostic bot execution, personality, utility-ranking, and tree-search toolkit built on `@bame/core` (`defineGame`, `simulate`), helping games with different AI needs (1-ply utility for Monopoly/Catan, rollouts/search for Cascadia/Risk/Brass: Birmingham).

- **Reference in `clans-of-midgatan`:**
  - `src/game/engine/bot/decisions.ts` (`runBotStep`, `botActions`, `UtilityAI<T>`)
  - `src/game/engine/bot/profiles.ts` (`BotDifficulty`, `BotTraitWeights`, `BotPersonalityDefinition`, `createBotRandom` [FNV-1a + Mulberry32], `traitBias`, `resolveBotContext`, `pickBalancedPersonality`)
  - `src/game/engine/extensions/compose.ts` (trait-weight delta patching by expansions/modules)
- **Deliverables (`packages/bot`):**
  1. **Utility AI ranker (`UtilityAI<T>`):** Priority tiers (`required` > `optional` > `fallback`), negative-utility pruning for optional moves, `traitBias`, difficulty-scaled jitter with high-confidence threshold bypass, deterministic canonical tie-breaking.
  2. **Loop-safe step runner (`runBotStep`):** Per-`(runtime, matchId, botId, turn)` `WeakMap` seen-`(stateFingerprint + action)` bounded cache + `maxUsesPerTurn` cap + configurable `hiddenRejections` fallback loop while halting on fatal transport/auth errors.
  3. **Personalities & seeded PRNG:** Generic `BotTraitWeights<TTrait>`, module trait-delta helpers, seeded `createBotRandom`, `resolveBotContext`, and `pickBalancedPersonality` for lobby rosters.
  4. **Forward search & rollouts *(new beyond Midgatan)*:** `evaluateState(view, playerId)` + deterministic `@bame/core` rollout/simulation runner with node/time budgets (Flat Monte Carlo rollouts, Expectimax for dice/tile bags, MCTS) for lookahead strategy games.
- **Guardrails:** Keep `@bame/bot` independent of `@bame/react` / DOM (`createBotTurnController` already lives in `@bame/vanilla` for client scheduling); keep hex/Catan heuristics (`src/game/engine/bot/heuristics.ts`) in Midgatan.

---

## Track 3: `@bame/core` Authoring, Modular Rules & Checkpoint Undo
**Goal:** Extract Midgatan's generic rule-authoring and expansion composition infrastructure into `@bame/core` (or `@bame/core/patterns`) so every new multi-variant board game doesn't reinvent settings schemas, module wiring, or hidden-info undo.

- **Reference in `clans-of-midgatan`:**
  - `src/game/engine/configuration/{author.ts,resolve.ts,definitions.ts}` (`setting`, `numberField`, `defineSettings`, `mergeConfiguration`, `describeConfiguration`, `applyDefinitionOverrides`)
  - `src/game/engine/extensions/{compose.ts,validate.ts}` (`configureModules` topological sort + cycle/conflict checks, `compileCatalog` registry + message namespace merging)
  - `src/game/engine/actions/action.ts` (`defineAction` unifying Valibot schema, `available`/`canPerform`/`execute`/`ai`, and UI interaction metadata)
  - `src/game/engine/undo.ts` (JSON checkpoint snapshot undo)
  - `src/game/engine/adapter.ts` (`createAdapter` rule-kit cache keyed by `(config, playerCount)`) & `src/game/presentation/text.ts` (serializable `MessageReference` translation resolver)
- **Deliverables (`packages/core`):**
  1. Declarative settings builder (`defineSettings` / `describeConfiguration`) uniting Valibot schema validation, defaults, `'setup' | 'live'` scope, and introspectable UI field metadata (`min`, `max`, `step`, `unit`, `visibleWhen`, `options`).
  2. Generic expansion/variant composer (`configureModules` + `compileCatalog`) handling module dependencies, incompatibilities, and catalog overrides.
  3. Opt-in checkpoint snapshot undo helper (safe when hidden draws/RNG make deterministic replay undo leaky).
  4. Optional `defineAction` + typed interaction descriptor pattern in `@bame/core/patterns` (and `MessageReference` resolver if clean and zero-dependency).
- **Guardrails:** Preserve `@bame/core`'s zero-framework dependency footprint and keep `defineGame` simple/unopinionated — expose these as opt-in helpers/subpath imports (e.g. `@bame/core/patterns`) rather than forcing boilerplate on small games like `lights-out` or `tic-tac-toe`.

---

## Track 4: `@bame/board` Spatial Topologies & Canvas Runtime
**Goal:** Expand `@bame/board` from pure camera/gestures into a reusable spatial-board & Canvas2D runtime kit covering hex grids (Cascadia, Catan), territory/route graphs (Risk, Brass: Birmingham), and smooth canvas/React integration.

- **Reference in `clans-of-midgatan`:**
  - `src/game/engine/board/topology.ts` (axial pointy-top hex math + `getTopology` vertex/edge/hex adjacency with bounded LRU + `WeakMap` cache)
  - `src/components/board/{frame-loop.ts,text-cache.ts,vector-icons.ts,table-controls.tsx,board-controller.ts,BoardFloatingMenu.tsx}`
  - `src/app/map-pins.ts` (scoped `localStorage` pin store pairing with `@bame/board`'s `projectAnnotations`)
- **Deliverables (`packages/board`):**
  1. **`@bame/board/hex`:** Framework-free pointy/flat-top axial hex math (`hexCenter`, `neighbor`, `cornerOf`, vertex/edge keys, cached topology graph).
  2. **`@bame/board/graph` *(new)*:** Lightweight territory/network graph primitives (adjacency, BFS/shortest-path, connected components, edge-ownership filtering for Risk continents & Brass canal/rail routes).
  3. **Canvas2D runtime helpers:** `FrameLoop` (coalescing RAF scheduler), `TextCache` (zoom-resilient glyph sprite cache), `VectorIcons` (`Path2D` SVG primitive compiler), and `map-pins` scoped store for `projectAnnotations`.
  4. **Controller & HUD bridge:** `TableControls` external camera store (zero React re-renders during pan/zoom) + DPR/`ResizeObserver`/multi-pointer input state machine from `board-controller.ts` (completing `@bame/board/src/controller.ts`).
- **Guardrails:** Keep hex/graph math 100% DOM-free so server/engine simulation and `@bame/bot` can import them cleanly; keep React-specific canvas/menu wrappers optional or in `@bame/board/react`.

---

## Adapter Family Backlogs
- **Clients (`packages/clients/`)**: see [packages/clients/BACKLOG.md](./packages/clients/BACKLOG.md)
- **Server (`packages/server/`)**: see [packages/server/BACKLOG.md](./packages/server/BACKLOG.md)
- **Storage & Realtime (`packages/storage/`)**: see [packages/storage/BACKLOG.md](./packages/storage/BACKLOG.md)
