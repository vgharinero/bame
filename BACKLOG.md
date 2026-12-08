# Bame Package Backlog

Independent workstreams ready to pick up **one topic per fresh agent/run**. Each track lists its concrete goal, existing code in `/workspaces/clans-of-midgatan/src` to use as reference/inspiration (not blind copy-paste), deliverables, and guardrails.

---

## Track 1: Replay, `@bame/sandbox` & `@bame/devtools` (+ Midgatan sandbox and creative mode)
**Goal:** Game-agnostic building blocks instead of Midgatan's bespoke sandbox: `extendGame` and replay/snapshot/scenario tools in `@bame/core`, a shippable `@bame/sandbox` (edits, pause, seats, plugins), a dev-only `@bame/devtools` (store, network simulation, `<bame-devtools>` panel), and on top of them Midgatan's player-facing **creative** mode.

- **Phases 1A, 1B, 1H1, 1H2 and 1H2b — done.** State, decisions still in force, known gaps and testing notes: **[docs/plans/track-1-status.md](./docs/plans/track-1-status.md)**. Read it before any Track 1 work.
- **Next, in this order, one session each.** Both repos, on `main`, no branches. Don't commit until the owner has validated the result. Each step ends with bame `pnpm build && pnpm check && pnpm typecheck && pnpm test` and Midgatan `pnpm check && pnpm test && pnpm build` passing, plus a short report of what to try in the app.

### 1H1 — Tests that catch real breakage *(Completed)*
Flaky tests fixed (leaked storage mocks in Midgatan, now `blockStorage()` and an architecture check; a real early-timer bug in `createResponseWindowStore` behind the Vue/React ones); `runBotStep({ generation })` plus the controller's `resetKey` (handed to `runStep`) replace manual `resetBotStepMemory` (removed); bame cross-package tests in `packages/integration`; Midgatan `pnpm test:devtools` browser smoke test; `rng` and `turn-timer` tests trimmed. Details in the status doc's testing notes.

### 1H2 — `MatchArena` without dev code *(Completed)*
Production components read no devtools: sessions pass `dev.present(live)` (state, turn, `canMove`, moves, error, notifications, plus `key` and `animate`) to the arena, and UI Lab previews and scrub substitute those inputs; notifications are a controlled feed (`useMatchNotifications`); sandbox options arrive as `unlimitedResources`/`buildingRules`/`boardPick` props; `?seed`/`?autoplay`/`?botDelay` via `useLocalMatchOverrides`; `src/devtools/scenarios/` → `previews/`; the architecture check blocks devtools imports from `src/components/`.

### 1H2b — Devtools usability pass *(Completed)*
Tabs Players / Edit / Rules / States / History / Inspect / UI Lab / Network (online only). "Played by" (You / Bot) is `sandbox.controlled`, every other seat is a bot, viewing a bot seat is read-only; Pause/Step in the header; Edit forms from field `choices`/`initial`/`subject` and action `group`/`submit`/`visible` (module tools hidden when the module is off); scenarios with descriptions, filtered by module; History diff; searchable Inspect tree; UI Lab reorganized (one-click states, no production/ticker previews). Details in the status doc.

### 1H3 — Player-facing text (i18n contract) for sandbox and devtools
Creative mode shows sandbox actions to players, in their language. Today some field labels still fall back to schema keys, untranslated error codes show humanized, devtools chrome is English-only (strings with parameters already in `element/messages.ts`), and Midgatan detects missing translations by comparing strings.
1. Every player-visible string in sandbox data is `Text`: field labels (no raw keys), option labels, action descriptions. Error codes resolve as messages (`errors:<CODE>` + params) with a readable fallback.
2. One translate contract for hosts: `translate(text, params?) => string | undefined` (`undefined` = missing, so fallbacks chain without string comparison).
3. Devtools chrome through a catalog (`devtools` namespace): bame ships English, hosts add or override languages and pass `locale`; the panel follows the app language. Midgatan provides Spanish.
4. Midgatan: devtools `translate` becomes one lookup over app + game + all installed module catalogs; remove the module-level caches and per-call translator creation in the devtools path.

### 1C — Creative mode: plan, then build
Planning session with the owner first; output `docs/plans/track-1c-creative.md` (self-contained: decisions, API, steps, tests, verification), then implementation sessions.
- Inputs: the status doc's layering and the memory note on the creative/devtools split. Creative is a real lobby mode on `@bame/sandbox` with a curated plugin; devtools stay dev-only.
- `MatchArena.tsx` is 965 lines after 1H2; it likely needs splitting (e.g. board interaction, HUD, presentations) before creative UI lands in it.
- Questions to settle: which edits are player-facing (`audience` tags exist on actions); UX inside the arena, not the devtools panel; what creative reuses from devtools (the data layer: `listSandboxActions`, field descriptors, `resolvePick`; not the panel); a settings form from `describeConfiguration` descriptors shared with the lobby; local first or online at once; production wiring (`sandboxGame` is excluded from production bundles today; online needs server registration and an editor policy via `state.sandbox.editors`); undo for edits; i18n registry in Midgatan (Track 6) before or after.

### Midgatan browser (e2e) flows: about 5 in total
E2E only for critical paths a human would otherwise check by hand (testing policy in the status doc's testing notes). Today: the devtools smoke test and a full bot game (`pnpm test:devtools`). Future ones, each with the work that makes it possible:
- **Creative-mode golden path** (with 1C): lobby → creative match → a player-facing edit → keep playing → the edit holds.
- **Online editing** (with online editing, 1C or later): two browser contexts against the real server; one edits, the other sees the change, and both keep playing.
Adding a sixth flow means merging or retiring one first.

### After 1C — devtools polish (dev-only)
Online seat names in the Players tab; verify devtools on online matches beyond the Network tab.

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

## Track 6: Code hardening *(Logged; pick items between tracks)*
**Goal:** Readability and consistency after the fast Track 1 build-out. Small, mechanical steps; no behaviour changes.

- **Duplicated helpers:** `AnyGame` is defined 4 times (`core/engine/extend-game.ts`, `sandbox/src/game.ts`, `devtools/src/history.ts`, `devtools/src/element/host.ts`); `StateIn`/`ViewIn`/`ConfigIn`/`MovesIn` in `extend-game.ts` and `sandbox/src/game.ts` duplicate core's `StateOf`/`ViewOf`/`ConfigOf`/`MovesOf`; `isRecord`/`isPlainObject` exist 4 times. Export one of each from core.
- **Oversized files:** `core/src/services/network.ts` (1,614 lines), `core/src/engine/runner.ts` (881), `sandbox/src/game.ts` (~550, one closure: split registry, gate, hooks), `devtools/src/element/element.ts` (~750: split drag, sync, panel chrome), `devtools/src/react.ts` (one ~300-line hook with refs).
- **Type erasure in the sandbox:** 6 `as unknown as` casts and ~33 lint suppressions in `packages/sandbox/src`; reduce where the generic types allow.
- **Devtools store:** network settings live in string-keyed `overrides` (`'network.latencyMs'`, named by `NETWORK_OVERRIDES`); consider a typed network slice.
- **Dev-only match loading in core:** `matches.load`/`getFull` sit in the core matches service behind `allowMatchLoad`; consider a separate dev adapter.
- **Midgatan i18n registry:** several i18next instances (global, per match provider, per rule kit) and `moduleTranslation()` creating a new instance per call; `mergeCatalogs` hardcodes `en`/`es`; Midgatan pipes bame's `resolveMessage` into i18next while bame's `createMessageResolver` goes unused. Target: one catalog registry (app + game + modules), a cached translator per (locale, catalog set), languages from `locale.ts`; decide i18next for React UI copy and bame's resolver for game content (server, canvas, bots) vs i18next everywhere.
- **Midgatan leftovers:** `src/game/sandbox/index.ts` is a one-function wrapper around `createSandbox`; ~40 CSS classes in `src/styles/{primitives,game-ui,lobby}.css` were unused before 1B (ask the owner before deleting).

---

## Track 7: Extraction candidates from Midgatan *(Logged; pick up when a second game needs them)*
**Goal:** Move what more than one game needs into bame, but only once a second game (Risk, Monopoly, …) gives a second example: extracting from one game alone means guessing the API. Not audited in depth; verify each before extracting.

- **Bots:** Midgatan's `useBotTurn` wrapper (delay per phase, speed from appearance settings, trade-response deadlines); the trade-response window (`src/components/session/useTradeResponseWindow.ts`).
- **Sandbox:** ready-made actions for core patterns: set a player's ledger/resources, give or remove cards from a `deck`, force the next dice roll, jump to a phase, erase a piece. A bridge from `configureModules` modules to `composeSandboxPlugins` (Midgatan's per-module `sandbox` contributions with `quickStart`/`reset` hooks).
- **Devtools:** a generic "preview overrides" API for UI Lab tools (instead of each game's own React context); settings rendered in the Rules tab straight from `describeConfiguration` descriptors (replacing Midgatan's `LiveSettings` slot); seat names and avatars from a generic roster.
- **Game features:** player-to-player trading (offers, revisions, response windows; `src/game/engine/trading/players.ts`), dice and resource presentation (dice flight, resource flights), event ticker and turn announcements, hidden-hand mechanics (steal, forced discard), bank/market, lobby roster UX (avatars, bot rosters, appearance settings).

---

## Adapter Family Backlogs
- **Clients (`packages/clients/`)**: see [packages/clients/BACKLOG.md](./packages/clients/BACKLOG.md)
- **Server (`packages/server/`)**: see [packages/server/BACKLOG.md](./packages/server/BACKLOG.md)
- **Storage & Realtime (`packages/storage/`)**: see [packages/storage/BACKLOG.md](./packages/storage/BACKLOG.md)
