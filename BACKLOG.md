# Bame Package Backlog

Independent workstreams ready to pick up **one topic per fresh agent/run**. Each track lists its concrete goal, existing code in `/workspaces/clans-of-midgatan/src` to use as reference/inspiration (not blind copy-paste), deliverables, and guardrails.

---

## Track 1: Replay, `@bame/sandbox` & `@bame/devtools` (+ Rework Midgatan Sandbox)
**Goal:** Replace Midgatan's coupled ~5,145-line bespoke sandbox with game-agnostic building blocks: an `extendGame` primitive and replay/snapshot/scenario tools in `@bame/core`, a shippable `@bame/sandbox` (edits, pause, seats, plugins — usable for dev tooling, creative modes, online playtesting), and a dev-only `@bame/devtools` (UI state store, network simulation, and later the UI).

- **Phase 1A — headless core, sandbox, devtools store + Midgatan engine migration:** **implementation agents: read only [docs/plans/track-1a-sandbox-devtools.md](./docs/plans/track-1a-sandbox-devtools.md)** — it is self-contained (decisions, API, steps, tests, verification). Do not use the rest of this file as instructions.
- **Phase 1B — `<bame-devtools>` UI, devtools in every non-prod Midgatan mode, deletion of Midgatan's drawer/preview UI and sandbox lobby mode:** **implementation agents: read only [docs/plans/track-1b-devtools-ui.md](./docs/plans/track-1b-devtools-ui.md)**.
- **Phase 1C — Midgatan creative mode (player-facing, over `@bame/sandbox`; later multiplayer + online editing):** *Not planned yet.* Needs product design first. 1B ships it as a disabled "coming soon" lobby option.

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
- **Same question for `@bame/devtools/react`:** it mirrors `@bame/board/react` (optional React peer, subpath of the agnostic package); settle the framework-export convention for both together.

---

## Adapter Family Backlogs
- **Clients (`packages/clients/`)**: see [packages/clients/BACKLOG.md](./packages/clients/BACKLOG.md)
- **Server (`packages/server/`)**: see [packages/server/BACKLOG.md](./packages/server/BACKLOG.md)
- **Storage & Realtime (`packages/storage/`)**: see [packages/storage/BACKLOG.md](./packages/storage/BACKLOG.md)
