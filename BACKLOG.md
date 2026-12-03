# Bame Package Backlog

Independent workstreams ready to pick up **one topic per fresh agent/run**. Each track lists its concrete goal, existing code in `/workspaces/clans-of-midgatan/src` to use as reference/inspiration (not blind copy-paste), deliverables, and guardrails.

---

## Track 1: `@bame/devtools` (+ Rework Midgatan Sandbox)
**Goal:** Build a game-agnostic, dev-only devtools/sandbox package replacing Midgatan's coupled ~5,145-line bespoke sandbox (`877` engine + `4,268` UI + `578` CSS), split cleanly into **Phase 1A (headless logic + Midgatan teardown)** and **Phase 1B (`<bame-devtools>` Shadow-DOM shell)**.

- **Reference in `clans-of-midgatan`:**
  - Engine sandbox: `src/game/engine/sandbox/{game.ts,moves.ts,setup.ts,reset.ts,view.ts,types.ts,settings.ts}` and module hooks in `src/game/modules/{extended,seafarers}/sandbox/*`
  - UI & previews: `src/components/session/SandboxMatchSession.tsx`, `src/components/sandbox/{SandboxTools.tsx,OnlinePreviewTool.tsx,DicePreviewTool.tsx,HudPreviewTool.tsx,DialogsPreviewTool.tsx,CardsPreviewTool.tsx,PhasePreviewTool.tsx,StealPreviewTool.tsx}`
- **Deliverables — Phase 1A (`@bame/devtools` headless core + Midgatan cleanup):**
  1. **Headless engine wrapper (`createSandboxGame(game, plugin)`):**
     - Injects a generic `sandbox` state slice (`paused`, `controlledPlayerId`), pause-aware `checkMove`, and generic moves (`sandbox:pause`, `sandbox:controlSeat`, `sandbox:takeTurn`, `sandbox:step`, `sandbox:edit(id, payload)`, `sandbox:configure`).
     - Clean plugin interface (`quickStart`, `onReset(ctx, reason)`, schema-driven `actions[]`, `applyViewOverrides`) instead of hardcoded game moves/settings.
     - Actions declare a `behavior` hint: `'stay-open'` | `'pick-on-board'` (`continuous?: boolean`) | `'collapse-preview'` | `'timeline'` | `'override'`.
  2. **Deterministic replay, snapshots & state diff (missing in Midgatan):**
     - Move-log / seed time-travel store (`Setup -> Move #N`), state-diff helper, and JSON scenario snapshot import/export so any game (Risk, Monopoly, Cascadia, Brass) can jump cleanly to mid/late-game repros.
  3. **Unified devtools UI state store (`createDevtoolsStore`):**
     - Manages `panelMode` (`'minimized' | 'open' | 'picking' | 'scrubbing'`), `corner` (`'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'`), `activeTool` (for board-pick actions), `overrides` map (`OnlinePreviewTool` state logic, error toggles, per-seat presence), `timeline` (`playing`, `timeMs`, `durationMs`), and a single `busy` flag (auto-pausing bots during picking/previewing/scrubbing).
  4. **Midgatan cleanup:**
     - Remove Midgatan's old `src/components/sandbox/*` drawer/preview UI and obsolete UI tests, strip the 5 `*Preview` / `*Busy` props from `MatchArena.tsx` and `SandboxMatchSession.tsx`, and migrate `src/game/engine/sandbox/*` onto `@bame/devtools`'s plugin API.
- **Deliverables — Phase 1B (`@bame/devtools/element` Next.js-style Shadow-DOM Web Component):**
  1. **Zero-framework `<bame-devtools>` custom element (Shadow DOM):**
     - Works in React, Vue, Svelte, and Vanilla/Canvas games with zero CSS leakage or React/Tailwind dependencies.
     - **Minimalist developer aesthetic (~200 lines scoped CSS):** Crisp Next.js Dev Indicator style—a small corner pill (`Bame · 2 active` / `Paused`) draggable/snappable to any of the 4 screen corners (persisted in `localStorage`), dark neutral surface (`1px` subtle border, monospace IDs/JSON, native controls/range slider).
  2. **Unified 4-mode interaction UX:**
     - Clicking the corner chip opens a compact corner-anchored panel with tabs: **Table** (seats, `takeTurn`, AI pause/`Step 1`), **Actions & Rules** (auto-generated inputs + preset chips from `defineSandboxAction` / `defineSettings`), **Timeline/Diff** (move scrubber + JSON snapshots), **Network** (simulated reconnect/errors/per-seat presence), and **`<slot name="scenarios">`** (escape hatch for game-rendered visual preview galleries in the app's own CSS).
     - `pick-on-board` tools collapse the panel into a tiny corner pill (`"Click board: <label> [Done]"`); `collapse-preview` hides the drawer while inspecting modals/banners; `timeline` collapses into a slim 1-line playback scrub bar; minimized chip shows an active-overrides badge with 1-click Reset.
- **Guardrails:** Keep `@bame/devtools` optional/dev-only (zero runtime cost in production builds); never bake React/Vue or Catan concepts (`resources`, `awards`, `dice`, `robber`) into `@bame/devtools`.

---

## Track 2: `@bame/bot` (Utility AI + Budgeted Search & Rollouts) *(Completed)*
**Goal:** Provide a domain-agnostic bot execution, personality, utility-ranking, and tree-search toolkit built on `@bame/core` (`defineGame`, `simulate`), helping games with different AI needs (1-ply utility for Monopoly/Catan, rollouts/search for Cascadia/Risk/Brass: Birmingham).

- **Status:** Completed in `packages/bot` (`personality.ts`, `utility.ts`, `step.ts`, `search/{model,core-model,flat-mc,expectimax,mcts}.ts`). `@bame/core` gained shared `awaitingPlayers` / `isAwaitingPlayer` turn helpers. Midgatan adoption pending.

- **Reference in `clans-of-midgatan`:**
  - `src/game/engine/bot/decisions.ts` (`runBotStep`, `botActions`, `UtilityAI<T>`)
  - `src/game/engine/bot/profiles.ts` (`BotDifficulty`, `BotTraitWeights`, `BotPersonalityDefinition`, `createBotRandom` [FNV-1a + Mulberry32], `traitBias`, `resolveBotContext`, `pickBalancedPersonality`)
  - `src/game/engine/extensions/compose.ts` (trait-weight delta patching by expansions/modules)
- **Deliverables (`packages/bot`):**
  1. [x] **Utility AI ranker (`UtilityAI<T>`):** Priority tiers (`required` > `optional` > `fallback`), negative-utility pruning for optional moves, `traitBias`, difficulty-scaled jitter with high-confidence threshold bypass, deterministic canonical tie-breaking.
  2. [x] **Loop-safe step runner (`runBotStep`):** Per-`(runtime, matchId, botId, turn)` `WeakMap` seen-`(stateFingerprint + action)` bounded cache + `maxUsesPerTurn` cap + configurable `hiddenRejections` fallback loop while halting on fatal transport/auth errors.
  3. [x] **Personalities & seeded PRNG:** Generic `BotTraitWeights<TTrait>`, module trait-delta helpers, seeded contexts on core `GameRandom` (no separate bot PRNG), game-defined difficulty ladders (`defineBotDifficulties`), `resolveBotContext`, and `pickBalancedPersonality` for lobby rosters.
  4. [x] **Forward search & rollouts *(new beyond Midgatan)*:** `evaluateState(view, playerId)` + deterministic `@bame/core` rollout/simulation runner with node/time budgets (Flat Monte Carlo rollouts, Expectimax for dice/tile bags, MCTS) for lookahead strategy games.
- **Guardrails:** Keep `@bame/bot` independent of `@bame/react` / DOM (`createBotTurnController` already lives in `@bame/vanilla` for client scheduling); keep hex/Catan heuristics (`src/game/engine/bot/heuristics.ts`) in Midgatan.

---

## Track 3: `@bame/core` Authoring, Modular Rules & Checkpoint Undo *(Completed)*
**Goal:** Extract Midgatan's generic rule-authoring and expansion composition infrastructure into `@bame/core` (or `@bame/core/patterns`) so every new multi-variant board game doesn't reinvent settings schemas, module wiring, or hidden-info undo.

- **Status:** Completed in `@bame/core/patterns` (`schema.ts`, `settings.ts`, `modules.ts`, `checkpoint-undo.ts`, `actions.ts`, `messages.ts`) and adopted in `clans-of-midgatan`.
- **Reference in `clans-of-midgatan`:**
  - `src/game/engine/configuration/{author.ts,resolve.ts,definitions.ts}` (`setting`, `numberField`, `defineSettings`, `mergeConfiguration`, `describeConfiguration`, `applyDefinitionOverrides`)
  - `src/game/engine/extensions/{compose.ts,validate.ts}` (`configureModules` topological sort + cycle/conflict checks, `compileCatalog` registry + message namespace merging)
  - `src/game/engine/actions/action.ts` (`defineAction` unifying Valibot schema, `available`/`canPerform`/`execute`/`ai`, and UI interaction metadata)
  - `src/game/engine/undo.ts` (JSON checkpoint snapshot undo)
  - `src/game/engine/adapter.ts` (`createAdapter` rule-kit cache keyed by `(config, playerCount)`) & `src/game/presentation/text.ts` (serializable `MessageReference` translation resolver)
- **Deliverables (`packages/core/src/patterns`):**
  1. [x] Declarative settings builder (`defineSettings` / `describeConfiguration` + `setting`, `numberField`, `booleanField`, `textField`, `choiceField`, `listField`) uniting Standard Schema validation (Valibot, Zod, ArkType, or built-in), defaults, `'setup' | 'live'` scope, and introspectable UI field metadata (`min`, `max`, `step`, `unit`, `visibleWhen`, `options`).
  2. [x] Generic expansion/variant composer (`configureModules` + `compileCatalog`) handling module dependencies, incompatibilities, and catalog overrides.
  3. [x] Opt-in checkpoint snapshot undo helper (`withCheckpointUndo`, `captureCheckpoint`, `restoreCheckpoint`, `clearCheckpoint`, `hasCheckpoint`, `stripCheckpoint`).
  4. [x] Optional `defineAction` / `createActionDefiner` + domain-parameterizable `ActionInteraction` descriptor pattern (`next` follow-ups) and zero-dependency `MessageReference` resolver (`resolveMessage`, `createMessageResolver`).
- **Guardrails:** Preserve `@bame/core`'s zero-framework dependency footprint and keep `defineGame` simple/unopinionated — expose these as opt-in helpers/subpath imports (e.g. `@bame/core/patterns`) rather than forcing boilerplate on small games like `lights-out` or `tic-tac-toe`.

---

## Track 4: `@bame/board` Spatial Topologies & Canvas Runtime *(Completed)*
**Goal:** Expand `@bame/board` from pure camera/gestures into a reusable spatial-board & Canvas2D runtime kit covering hex grids (Cascadia, Catan), territory/route graphs (Risk, Brass: Birmingham), and smooth canvas/React integration.

- **Status:** Completed across `@bame/board/hex`, `@bame/board/graph`, `@bame/board/canvas`, and `@bame/board/react`, and adopted in `clans-of-midgatan`.
- **Reference in `clans-of-midgatan`:**
  - `src/game/engine/board/topology.ts` (axial pointy-top hex math + `getTopology` vertex/edge/hex adjacency with bounded LRU + `WeakMap` cache)
  - `src/components/board/{frame-loop.ts,text-cache.ts,vector-icons.ts,table-controls.tsx,board-controller.ts,BoardFloatingMenu.tsx}`
  - `src/app/map-pins.ts` (scoped `localStorage` pin store pairing with `@bame/board`'s `projectAnnotations`)
- **Deliverables (`packages/board`):**
  1. [x] **`@bame/board/hex`:** DOM-free pointy/flat-top axial hex math (`{ q, r }` and `'q,r'` coords, `hexCenter`, `pixelToHex`, `neighbor`, `onBoardNeighbors`, `cornerOf`, `hexCorners`, `hexBounds`, vertex/edge keys, stateless `buildHexTopology` + `createHexTopologyCache`).
  2. [x] **`@bame/board/graph`:** DOM-free territory/network graph primitives (`createBoardGraph`, `subgraph`, `bfs`, `shortestPath`, `weightedShortestPath`, `isConnected`, `connectedComponents`, `longestTrail` for Risk continents, Brass canal/rail routes, and Catan roads).
  3. [x] **Canvas2D runtime & annotations (`@bame/board/canvas`):** `FrameLoop` (coalescing RAF scheduler), `TextCache` (bounded LRU glyph sprite cache with alignment/baseline), `VectorIcons` (`Path2D` SVG/descriptor compiler), `createAnnotationStore` (scoped `localStorage`/custom store for `BoardAnnotation`), `createBoardTargetInteraction` (delayed hover, touch two-tap preview, keyboard focus), and `positionBoardTooltip`.
  4. [x] **Controller, HUD bridge & React bindings (`@bame/board/canvas`, `@bame/board/react`):** `CameraBridge` + `createHudStore` external stores (zero React re-renders during pan/zoom), `CanvasBoardController` (DPR/`ResizeObserver`/fonts/visibility/reduced-motion/multi-pointer runtime), and optional `@bame/board/react` hooks (`CameraBridgeProvider`, `useCamera*`, `useHudStore`, `useAnnotations`, `<MapViewport>`).
- **Guardrails:** Keep hex/graph math 100% DOM-free so server/engine simulation and `@bame/bot` can import them cleanly; keep React-specific canvas/menu wrappers optional or in `@bame/board/react`.

---

## Track 5: `@bame/board` Framework Split *(Deferred)*
**Goal:** Make `@bame/board`'s main entry framework-free and give board's external stores one subscription contract, so React (and later Vue) bindings are thin wrappers instead of per-store adapters.

- **Pick up when:** the first non-React consumer imports `@bame/board` (a Vue/vanilla game, a Node script, or `@bame/devtools` touching board), Vue board bindings are needed, or before adding more board stores. Today `index.tsx` re-exports `react.js`, so `import '@bame/board'` fails without React installed. If only that blocks you, dropping that re-export is a standalone one-line fix.
- **Current state:** `react` is an optional peer; `react.tsx` hand-rolls a `useSyncExternalStore` adapter per store because each store has a different shape: `HudStore` (`getState`/`getServerSnapshot`, no-arg listener), `AnnotationStore` (`getAnnotations(scope)`), target interaction (`getSnapshot`, snapshot listener), `CameraBridge` (four per-field getters), `ViewportController` (`(camera, projection)` listener). Midgatan imports `@bame/board` (only `Point`/`FIT_CAMERA`), `/canvas`, `/hex`, `/graph`, and `/react` (`table-controls.tsx`, `map-pins.ts`).
- **Deliverables (`packages/board`):**
  1. **Framework-free main entry:** `.` exports what `canvas.ts` exports today (`index.tsx` -> `index.ts`); remove the `/canvas` subpath. Keep `/hex` and `/graph` separate (DOM-free, imported by rules code).
  2. **One store contract:** every board store exposes `getSnapshot()` + `subscribe((snapshot) => void)` (structurally `@bame/vanilla`'s `ReadableStore` minus `destroy`, since board stores are caller-owned). `CameraBridge` exposes one stable `{ ready, fit, zoom, dragging }` snapshot; `HudStore.getState` -> `getSnapshot`; annotations get a scoped view.
  3. **Collapse `@bame/board/react`:** one `useBoardStore(store, selector?, isEqual?)`; `useCameraReady/Fit/Zoom/Dragging`, `useHudStore`, `useAnnotations` become one-line selectors or are removed. Keep `react` an optional peer.
  4. **Midgatan migration:** `@bame/board/canvas` -> `@bame/board` (~10 imports) plus any `/react` renames; rebuild bame dist and run both test suites.
- **Open decisions:** keep or delete `<MapViewport>` (no consumers outside board tests; neither are `useCameraDragging`/`useCameraBridge`); whether to extract a framework-free `mountViewport(host, options)` so a future `@bame/board/vue` can share the viewport wiring; whether to add `@bame/board/vue` now for parity or only when a Vue game exists.
- **Guardrails:** Keep board bindings as subpaths of `@bame/board` (not a separate `@bame/board-react`, and not merged into `@bame/react`, which binds the core runtime and must not depend on board). Don't share `@bame/react`'s `useVanillaStore` with board: it owns store lifecycle (create/destroy), while board stores are caller-owned.

---

## Adapter Family Backlogs
- **Clients (`packages/clients/`)**: see [packages/clients/BACKLOG.md](./packages/clients/BACKLOG.md)
- **Server (`packages/server/`)**: see [packages/server/BACKLOG.md](./packages/server/BACKLOG.md)
- **Storage & Realtime (`packages/storage/`)**: see [packages/storage/BACKLOG.md](./packages/storage/BACKLOG.md)
