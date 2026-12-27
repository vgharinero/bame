# Track 1C — Creative Mode: Design & Implementation Plan

Self-contained specification and execution plan for **Track 1C (Creative Mode)** across `bame` (`c:\dev\projects\bame`) and `clans-of-midgatan` (`c:\dev\projects\clans-of-midgatan`). Both repos are on `main` (no feature branches); **do not commit until the owner validates the result**.

## Fresh-Session Orientation

Before editing, read these files to align with current conventions and exact signatures:
- **Context & invariants:** [track-1-status.md](./track-1-status.md) and [BACKLOG.md](../../BACKLOG.md)
- **`bame` sandbox:** `packages/sandbox/src/{define,builtins,fields,game}.ts`
- **`bame` devtools helpers to extract:** `packages/devtools/src/element/{pick,forms}.ts`, `packages/devtools/src/element/tabs/{edit,rules}.ts`
- **Midgatan engine & sandbox:** `src/game/application.ts`, `src/game/engine/{adapter,game,setup,events}.ts`, `src/game/engine/configuration/resolve.ts`, `src/game/engine/resources/inventory.ts`, `src/game/engine/structures/build.ts`, `src/game/engine/turns/discard.ts`, `src/game/engine/sandbox/{plugin,setup,types,messages}.ts`
- **Midgatan UI & server:** `src/app/{modes,configuration-summary,online-lobby}.ts`, `src/components/MatchArena.tsx`, `src/components/session/{LocalMatchSession,OnlineMatchSession}.tsx`, `src/server/{bame,notifications}.ts`, `scripts/check-bundle.mjs`

---

## 1. Product Identity & Boundaries

- **What Creative Mode is:** A player-facing **"open box / free table"** game mode (like Minecraft Creative or house-rule tabletop play). Players enter to test expansions, teach friends, build freely without constraints, or tweak rules mid-match — **1+ players** (solo, with bots, or online with friends), isolated from future competitive/ranked stats (`clans-of-midgatan-creative` game ID).
- **What Creative Mode is NOT:**
  - **Not Devtools:** `@bame/devtools` (`<bame-devtools>`, `Inspect`, `History` fork/diff, `Network`, `UI Lab`, `States`, seat impersonation, forced phase/awards/pause) remains 100% dev-only and never enters production bundles.
  - **Not a Map Editor (for 1C):** Designing custom hex/number/port maps is content creation usable across normal modes (`online` and `local` via `PregameConfiguration` → Scenario) in a future track. Update `modes.creative.description` in Midgatan lobby catalogs so 1C does not promise a map editor yet.

---

## 2. Settled Design Decisions

### A. Audience, Engine Enforcement & `editors`/`controlled` Policy

1. **Creative action set (`audience: ['creative']`):**
   - `midgatan:quick-start` (skip initial placement draft)
   - `midgatan:roll` (choose dice result — included so players can teach rules and trigger expansion/threat numbers on an open table; retains its existing `available` check requiring the active turn)
   - `midgatan:erase` (board-pick piece removal)
   - `midgatan:resources` (adjust player resources — with safe `add` vs `set` mode; see 2.B.3)
   - `midgatan:card` & `midgatan:clear-cards`
   - `seafarers:set-cloth` (when Seafarers cloth voyage is active)
   - Built-in `sandbox:configure` (live game rule settings)
   - Built-in `sandbox:option` restricted to options tagged `audience: ['creative']`: `unlimitedResources`, `freeBuild`, `endless`

2. **Devtools-only (`audience: ['debug']` or untagged — rejected with `SANDBOX_FORBIDDEN` in Creative matches):**
   - `outOfTurn` option, `midgatan:phase`, `midgatan:award`, `midgatan:clear-awards`, `sandbox:pause`, `sandbox:step`, `sandbox:control`, `sandbox:takeTurn`.

3. **Game-agnostic `@bame/sandbox` enforcement (never hardcode `'creative'` inside `@bame/sandbox`):**
   - Add `audience?: string[] | 'all'` to `SandboxCoreState` (default `'all'`), configurable via `SandboxGameOptions.defaults`.
   - Add optional `builtinAudience?: Partial<Record<'sandbox:configure' | 'sandbox:pause' | 'sandbox:step' | 'sandbox:control' | 'sandbox:takeTurn', string[]>>` to `SandboxGameOptions` so games decide which built-ins belong to which audience. Midgatan sets `builtinAudience: { 'sandbox:configure': ['creative'] }` on `creativeGame`.
   - Tag plugin options using `meta: { audience: ['creative'] }` (or `['debug']`) and expose `audience?: string[]` on `SandboxOptionDescriptor` (read from `field.meta?.audience` without adding sandbox concepts to `@bame/core/patterns`).
   - Enforce `state.sandbox.audience` inside `checkEdit` (`packages/sandbox/src/game.ts`) whenever `audience !== 'all'`:
     - **`sandbox:option`:** when `probe: true` (no payload), allow if at least one enabled plugin option's `audience` intersects `state.sandbox.audience`; when `probe: false`, require the target `payload.key`'s option `audience` to intersect `state.sandbox.audience`, otherwise fail with `SANDBOX_FORBIDDEN`.
     - **Other built-ins (`sandbox:configure`, etc.):** intersect `builtinAudience?.[id]` with `state.sandbox.audience`, otherwise fail with `SANDBOX_FORBIDDEN`.
     - **Plugin actions:** intersect `action.audience` with `state.sandbox.audience`, otherwise fail with `SANDBOX_FORBIDDEN`.
   - `listSandboxActions(game, view, { audience })` and `listSandboxOptions(game, view, { audience })` accept optional `audience?: string | string[] | 'all'` (and always intersect with `state.sandbox.audience` when `state.sandbox.audience !== 'all'`). Devtools passes no filter (or `'all'`) and sees everything.

4. **`editors` & `controlled` policy (fixing the online `controlled` trap):**
   - In `@bame/sandbox`, `state.sandbox.controlled` defaults to `[ctx.players[0].id]`. Without changing this for Creative Online, only the host would get `unlimitedResources` (since `sandbox:control` is forbidden in Creative).
   - Add optional `creative?: { editors?: 'host' | 'all'; seats?: 'host' | 'all' }` to `MidgatanConfigInput` and `configurationSchema` (`src/game/engine/configuration/resolve.ts` uses `v.strictObject`, so unknown keys are rejected unless declared there).
   - Rely on `@bame/core`'s lobby invariant (`packages/core/src/services/lobbies.ts`: `lobby.members[0].userId === lobby.hostId` at creation and after host transfer), so `ctx.players[0].id` is always the host in `setup()`.
   - In `creativeGame`'s plugin `setup` hook:
     - `editors`: `config?.creative?.editors === 'host' ? [ctx.players[0].id] : 'all'` (**Local:** `'all'`; **Online default:** `config.creative = { editors: 'host', seats: 'all' }`, with a host lobby toggle between `'host'` and `'all'`).
     - `controlled`: `config?.creative?.seats === 'all' ? ctx.players.map((p) => p.id) : [ctx.players[0].id]` (**Local with bots:** host/human seat so bots play normally; **Online:** every human seat so `unlimitedResources` applies to every human player).
   - In `LocalMatchSession.tsx`: derive `bots` from `aiSet` when running `creativeGame` (do **not** treat `!sandbox.controlled.includes(id)` as bots outside devtools `sandboxGame` / `sandbox:control`).
   - Non-editors in online Creative matches see a read-only badge / disabled controls.

### B. Creative Gameplay & Playability Fixes (Midgatan Engine)

1. **`unlimitedResources` without bank starvation or 250-card discards:**
   - Add helper `hasUnlimitedResources(state, playerId)`: true when `isSandbox(state) && state.sandbox.options.unlimitedResources && state.sandbox.controlled.includes(playerId)`.
   - In `src/game/engine/resources/inventory.ts` (`bankStock`): exclude players where `hasUnlimitedResources(state, id)` is true from `held`.
   - In `src/game/engine/sandbox/plugin.ts` (`refill`): set `hand[resource] = Math.max(hand[resource], SANDBOX_DEFAULTS.resourceReserve)` without clamping to `bankStock`. Result: unlimited seats always hold reserve (and show `∞` in `ResourceHand`) without draining the normal 19-card bank for bots or other seats.
   - In `src/game/engine/turns/discard.ts` (`startDiscards`): skip players where `hasUnlimitedResources(state, id)` is true so rolling a 7 never forces a ~250-card manual discard.
   - Keep `disableUnlimitedResources` capping hands back to `SANDBOX_DEFAULTS.initialResources` when toggled off.

2. **`freeBuild` bypasses piece `supply` limit:**
   - In `src/game/engine/structures/build.ts` (`placementError`): when `free === true`, skip the `(index.counts.get(...) ?? 0) >= def.supply` check so Free Building is not capped at 5 settlements / 4 cities / 15 roads. Keep normal supply checks when `free === false`.

3. **Safe `midgatan:resources` with hidden hands (`add` vs `set`):**
   - Because rival hands are hidden in `view`, a `SET` form starting at `0` wipes another player's hand when giving them resources.
   - Add an optional `mode` choice field (`'add' | 'set'`, default `'set'` for backwards compatibility with existing devtools calls/tests, `initial: (view, { subject }) => (subject && subject !== view.playerId ? 'add' : 'set')`).
   - In `'add'` mode: add each non-zero amount (`hand[r] = Math.min(SANDBOX_DEFAULTS.maxEditedResources, hand[r] + amount)`) without zeroing untouched resources (cap by `bankStock` only for non-unlimited targets, or cap cleanly by `maxEditedResources` so giving resources never silently fails on empty bank).
   - In `'set'` mode: preserve existing set behavior. In Creative UI, default hidden subjects to `'add'` and label both modes clearly in EN/ES.

4. **Transparent Creative Event Log (for Online & Local clarity):**
   - Emit concise `log(ctx, ...)` entries from creative actions (`midgatan:quick-start`, `midgatan:erase`, `midgatan:resources`, `midgatan:card`, `midgatan:clear-cards`, `seafarers:set-cloth`, `sandbox:option`, `sandbox:configure`, alongside existing `midgatan:roll`) using message keys in `creativeSandboxMessages` so online players see every creative edit in the match log.

### C. Shared `@bame/sandbox` Building Blocks (Framework-Agnostic)

Extract pure logic currently trapped inside `@bame/devtools/src/element/` into `@bame/sandbox` so Midgatan (and future Bame games) reuse it without importing `@bame/devtools`:
- **`resolveSandboxPick`** (from `devtools/element/pick.ts`): takes `{ game, view, activeTool, edit, endPick, audience? }` and returns `{ actionId, target, onPick } | null`.
- **Field & subject helpers** (from `devtools/element/forms.ts` & `tabs/edit.ts`): `isPickField`, `isSubjectField`, `getFieldInitialValue(field, subject)`.
- **Live settings helpers** (from `devtools/element/tabs/rules.ts`): `buildSettingsPatch(items, getValue)` (safe path writer ignoring `__proto__`/`constructor`/`prototype` + positive counts normalization), `canonicalSettingValue`, `isSettingValid(setting, value)`.
- **`visibleWhen` preservation:** `@bame/core/patterns` (`describeConfiguration`) and `@bame/sandbox` (`SandboxFieldDescriptor` / `SandboxSettingInput`) **already preserve `visibleWhen`**; only Midgatan's `liveSettingsFor` (`src/game/engine/sandbox/plugin.ts`) currently strips `visibleWhen: _visibleWhen` — stop stripping it there so live rules honor conditional visibility identically to pregame rules.
- Refactor `@bame/devtools` to import these helpers from `@bame/sandbox`.

### D. `MatchArena.tsx` Pre-Split (Do Before Creative UI)

Split `clans-of-midgatan/src/components/MatchArena.tsx` (~970 lines) into focused units with zero behavior change:
1. **`useMatchPresentations`** (`src/components/match/useMatchPresentations.ts`): `committedRef`, `rollPending`, `activeState`/`activeTurn`/`activeActing`, `victoryReady`, `cornerSpinning`/`cornerLandedEvent`/`lastSharedDiceRef`, `stealLiveWatching`, `rollOverlayBlocked`, and `presentationBusy` reporting.
2. **`BuildChoicesMenu` & `ArenaInteractionOverlays`** (`src/components/match/`): extract inline `BuildChoicesMenu` and `retainedInteraction` + `DefinitionAction` wrapper.
3. **`ArenaTradeDrawer`** (`src/components/hud/ArenaTradeDrawer.tsx`): encapsulate the `TradeDrawer` ↔ `moves.performAction('base:*-trade', ...)` / `check(...)` mapping.
4. `MatchArena.tsx` becomes a ~250-line layout/wiring orchestrator accepting optional `creative` slot/overlay props (keeping `MatchArena` free of `@bame/devtools` and keeping `scripts/check-architecture.mjs` green).

### E. In-Arena UX & Creative Live Settings Form

1. **In-arena Creative UX (Midgatan tabletop aesthetic, matching Devtools interaction patterns):**
   - A **"Creative" button/badge** in `MatchHeader` (shown when `isSandbox(state)` and user is in `editors`, or read-only badge when online non-editor).
   - Opens a **non-blocking side drawer** (`CreativeDrawer` built with Midgatan's design system: `Surface`, `Tabs`, `SettingsGroup`, `SettingsRow`, `Switch`, `SettingNumber`, `ResourceSelection`, `PlayerBadge`, `Button`) with three tabs:
     - **Table (`Mesa`):** match quick actions (`midgatan:quick-start`, `midgatan:roll`, `midgatan:erase`), player picker (`subject`, using `PlayerBadge`/avatars), and subject-targeted forms (`midgatan:resources` with `add`/`set`, `midgatan:card`, `midgatan:clear-cards`, `seafarers:set-cloth`), driven dynamically by `listSandboxActions(..., { audience: 'creative', subject })`.
     - **Free Rules (`Reglas libres`):** instant switches from `listSandboxOptions(..., { audience: 'creative' })` (`unlimitedResources`, `freeBuild`, `endless`).
     - **Live Rules (`Ajustes`):** live configuration form from `listSandboxSettings(...)` + `sandbox:configure`.
   - **Board pick (`midgatan:erase`):** mirrors Devtools `collapse-preview` / `pick-on-board` behavior — selecting Erase collapses the drawer and displays a compact floating tabletop pill (`"Erase mode: click a piece · Done"`) wired to `MatchArena`'s `boardPick` via `resolveSandboxPick`.

2. **Scoped `SettingsDescriptorForm` (Creative Live Rules only):**
   - Build `SettingsDescriptorForm` (`src/components/configuration/SettingsDescriptorForm.tsx`) using Midgatan UI primitives + `@bame/sandbox` (`buildSettingsPatch`, `canonicalSettingValue`, `isSettingValid`), specifically driven by `SandboxSettingDescriptor[]` from `listSandboxSettings(...)`.
   - Support `number`, `boolean`, `choice`, `counts`/`resources`, `list`, `group`/`subgroup`, `readOnly`, `visibleWhen`, `description`, dirty tracking, and explicit Apply/Reset.
   - **Do NOT refactor `RulesSection.tsx` or `DefinitionRules.tsx` in Track 1C.** Pregame lobby settings have scenario-baseline inheritance, `stealCount`/`stealingEnabled` coupling, `DRAFT_INLINE_FIELDS`, and `scenario.settingNotes`; unifying pregame onto `SettingsDescriptorForm` is a separate optional follow-up to avoid regression risk here.

### F. Lobby Flow, Solo Creative & Online Conversion

1. **1+ Players in Creative (`minPlayers: 1`, `allowSolo`):**
   - Creative allows starting with **1 human player** (0 bots allowed for solo map exploration; bots optional).
   - Add `allowSolo?: boolean` option to `createGame` / `createAdapter` (`src/game/engine/game.ts`, `src/game/engine/adapter.ts`) and `setup.ts`: when `allowSolo && playerCount === 1`, bypass `scenario.players.min` while still enforcing `scenario.players.max` and `validateStartingSupplies`.
   - Update `evaluateLobbyReadiness` (`src/app/configuration-summary.ts`) to accept an optional `game` parameter (default `midgatanGame`) so Creative lobbies evaluate readiness against `creativeGame` (`minPlayers: 1`).

2. **Lobby flow (`PreLobbyScreen` → `LobbyScreen`):**
   - Keep `PreLobbyScreen` clean with the 3-mode `LobbyModeToggle` (`online | local | creative`), removing `'creative'` from `isComingSoon` in `src/app/modes.ts` and updating `modes.creative.description` in lobby catalogs (no map-editor claim).
   - Selecting `creative` opens a Creative Local room (`LobbyScreen` with `mode="creative"`, `minPlayers = 1`, optional bots).
   - **In 1C-2 (Online conversion):** `LobbyScreen` in local creative mode provides an **"Open online room"** (`"Abrir sala online"`) button for the host. Clicking it calls `enterOnlineLobby` with `game: creativeGame.name` and `config: { ...config, creative: { editors: 'host', seats: 'all' } }` (clearing local bots with a clear notice since online lobbies are human-only), then transitions `AppSession` to online creative (`OnlineSession` + `OnlineMatchSession`). `bameClient.lobbies.joinByCode` in `src/app/online-lobby.ts` is already game-agnostic so friends join seamlessly via code/invite link.
   - Online Creative `LobbyScreen` exposes the host's editor permission toggle (`Host only` / `Everyone` → `config.creative.editors`).

### G. Undo & i18n / Production Bundle Boundary

1. **Checkpoint Undo (`undo: 'checkpoint'`):**
   - Set `undo: 'checkpoint'` on `sandbox:option` in `bame/packages/sandbox/src/builtins.ts` (so toggling `unlimitedResources`, `freeBuild`, or `endless` is undoable; verify existing devtools tests still pass).
   - Set `undo: 'checkpoint'` on deterministic creative actions in Midgatan: `midgatan:erase`, `midgatan:resources`, `midgatan:card`, `midgatan:clear-cards`, `seafarers:set-cloth`.
   - `midgatan:quick-start`, `midgatan:roll`, and `sandbox:configure` do **not** set `undo: 'checkpoint'` (they clear `state.checkpoint = null`; live rule settings remain directly editable/reversible from their form, and `undo.ts` keeps `preserveKeys: ['content', 'tradeUnavailable']` without re-deriving `RuleKit`).

2. **i18n & Production Bundle Boundary:**
   - **Split `src/game/engine/sandbox/messages.ts`** into:
     - `creativeSandboxMessages`: player-facing creative labels/hints/errors/log events (`unlimitedResources`, `freeBuild`, `endless`, `quickStart`, `roll`, `erase`, `resources` incl. `add`/`set`, `card`, `clearCards`, `seafarers:set-cloth`, `NO_PIECE`, `INVALID_AMOUNT`, `UNKNOWN_CARD`, `DICE_RANGE`, `TAKE_TURN_TO_ROLL`, plus creative log entry strings).
     - `debugSandboxMessages`: dev-only labels/errors (`phase`, `award`, `clearAwards`, `outOfTurn`, `INVALID_PHASE`, `INVALID_AWARD`, etc.).
   - **Filter debug-only plugin definitions at build time for `creativeGame`:** allow `midgatanSandboxPlugin(game, modules, { audience?: 'creative' | 'all' })` to omit debug-only actions and options when constructing `creativeGame` so debug action execution code does not enter production bundles either (keeping runtime `audience` enforcement in `@bame/sandbox` as well).
   - **Reuse `@bame/sandbox` locale packs & `ContentProvider`:**
     - Bundle `creativeSandboxMessages` + `{ sandbox: { en: sandboxMessages.en.sandbox, es: sandboxMessagesEs.es.sandbox }, errors: { en: sandboxMessages.en.errors, es: sandboxMessagesEs.es.errors } }` into `creativeGame`'s `RuleKit.messages` (leaving `midgatanGame` untouched) and into `gameError` / `feedbackTranslator` as needed so `SANDBOX_*` errors and creative action errors resolve cleanly in `en` and `es`.
     - Inside `CreativeDrawer`, resolve all descriptor `Text` via `translateMessage(i18n, value, { locale, namespaces: [...gameNamespaces(content), 'sandbox'], playerName })` from `src/game/presentation/text.ts` (zero extra `i18next` instances).
     - Put React Creative UI chrome copy (drawer title, tab labels, erase pill, empty states, online-convert button, editor permission toggle) in `match` (`src/components/match/messages/{en,es}.ts`) and `lobby` (`src/components/lobby/messages/{en,es}.ts`), keeping `catalog-coverage.test.ts` green.
   - **Update `scripts/check-bundle.mjs`:**
     - Remove `'sandboxEdit'` and `'Unlimited resources'`/`'Recursos ilimitados'` from `MARKERS` (Creative Mode ships `@bame/sandbox` + `creativeSandboxMessages`).
     - Keep `'bame-devtools'`, `'devtools-lab'`, `'Pause every seat a bot plays'`, `'Pausar todos los asientos que juega un bot'`.
     - Add debug-only sandbox markers from `debugSandboxMessages` (e.g. `'Set phase'`, `'Cambiar fase'`, `'Act out of turn'`, `'Actuar fuera de turno'`, `'Give award'`, `'Otorgar premio'`).

---

## 3. Execution Phases

### Phase 1C-0 — `MatchArena.tsx` Pre-Split (`clans-of-midgatan`)
1. Extract `useMatchPresentations` (`src/components/match/useMatchPresentations.ts`), `BuildChoicesMenu` + `ArenaInteractionOverlays` (`src/components/match/`), and `ArenaTradeDrawer` (`src/components/hud/ArenaTradeDrawer.tsx`).
2. Slim `MatchArena.tsx` to a ~250-line orchestrator with optional `creative` slot/overlay props.
3. Verify zero behavioral change via existing unit tests, `pnpm check`, and `pnpm test:devtools`.

### Phase 1C-1 — Shared `@bame/sandbox`, `bame` Enforcement & Creative Local (`bame` + `clans-of-midgatan`)

1. **`bame` (`@bame/sandbox`, `@bame/devtools`, `packages/integration`):**
   - Add `audience?: string[] | 'all'` to `SandboxCoreState` and `SandboxOptionDescriptor` (read from `field.meta?.audience`), plus `builtinAudience` on `SandboxGameOptions`.
   - Enforce `audience` in `checkEdit` (plugin actions, `sandbox:option` per key/probe, and other built-ins via `builtinAudience`) returning `SANDBOX_FORBIDDEN`.
   - Support `{ audience?: string | string[] | 'all' }` filtering in `listSandboxActions` and `listSandboxOptions` (intersecting with `state.sandbox.audience`).
   - Add `undo: 'checkpoint'` to `sandbox:option` in `packages/sandbox/src/builtins.ts`.
   - Export `resolveSandboxPick`, `isPickField`, `isSubjectField`, `getFieldInitialValue`, `buildSettingsPatch`, `canonicalSettingValue`, and `isSettingValid` from `@bame/sandbox`.
   - Update `@bame/devtools` to import those helpers from `@bame/sandbox`.
   - Add unit + integration tests in `packages/sandbox`, `packages/devtools`, and `packages/integration`.

2. **Midgatan Engine & i18n (`clans-of-midgatan`):**
   - Add `creative?: { editors?: 'host' | 'all'; seats?: 'host' | 'all' }` to `MidgatanConfigInput` and `configurationSchema` (`src/game/engine/configuration/resolve.ts`).
   - Add `allowSolo?: boolean` to `createGame` / `createAdapter` (`src/game/engine/game.ts`, `src/game/engine/adapter.ts`) and `setup.ts` (`allowSolo && playerCount === 1` bypasses `scenario.players.min`, keeps `max` + supplies checks).
   - Implement `hasUnlimitedResources` helper and update `bankStock` (`inventory.ts`), `refill` (`plugin.ts`), and `startDiscards` (`discard.ts`) so unlimited seats never starve the bank or trigger 250-card discards on a 7.
   - Skip piece `supply` limit in `placementError` (`build.ts`) when `free === true`.
   - Add `mode: 'add' | 'set'` (default `'set'`, UI initial `'add'` for hidden rival hands) to `midgatan:resources`.
   - Add creative event `log(ctx, ...)` entries to creative actions.
   - Tag `midgatanSandboxPlugin` & `seafarers` actions/options with `audience: ['creative']` (incl. `midgatan:roll`) vs `['debug']`; add `undo: 'checkpoint'` to deterministic creative actions (`erase`, `resources`, `card`, `clear-cards`, `seafarers:set-cloth`); add `{ audience?: 'creative' | 'all' }` filter option on `midgatanSandboxPlugin`.
   - Stop stripping `visibleWhen` in `liveSettingsFor` (`src/game/engine/sandbox/plugin.ts`).
   - Split `src/game/engine/sandbox/messages.ts` into `creativeSandboxMessages` and `debugSandboxMessages`.
   - Export `creativeGame` in `src/game/application.ts` (`name: 'clans-of-midgatan-creative'`, `minPlayers: 1`, `allowSolo: true`, `defaults: { audience: ['creative'] }`, `builtinAudience: { 'sandbox:configure': ['creative'] }`, `midgatanSandboxPlugin(..., { audience: 'creative' })`, bundling `creativeSandboxMessages` + `@bame/sandbox` EN/ES catalogs). Keep `sandboxGame` (`audience: 'all'`) for dev local devtools.
   - Update `gameError`, `evaluateLobbyReadiness` (accept optional `game` parameter), `catalog-coverage.test.ts`, and `scripts/check-bundle.mjs`.

3. **Midgatan Creative Live Settings Form & Arena UI (`clans-of-midgatan`):**
   - Build `SettingsDescriptorForm` (`src/components/configuration/SettingsDescriptorForm.tsx`) for `SandboxSettingDescriptor[]` using Midgatan UI primitives + `@bame/sandbox` helpers (leave `RulesSection.tsx` and `DefinitionRules.tsx` untouched).
   - Build `CreativeDrawer` + floating erase `boardPick` pill using `resolveSandboxPick`, `listSandboxActions`, `listSandboxOptions`, `listSandboxSettings`, and `translateMessage`.
   - Add Creative button/badge in `MatchHeader`.
   - Wire `creative` mode in `src/app/modes.ts` (remove from `isComingSoon`, update lobby description), `AppFlow.tsx`, `LocalSession.tsx`, and `LocalMatchSession.tsx` (passing `buildingRules`, `unlimitedResources`, `boardPick`, and creative drawer props to `MatchArena`; derive `bots` from `aiSet` for `creativeGame`, not from `!sandbox.controlled.includes(id)`).
   - Keep `audience: ['creative']` on the Creative UI even in `DEVTOOLS` builds so Creative Drawer never shows debug tools; `<bame-devtools>` (if attached) can still inspect `view`/`history`.

4. **Unit & E2E Tests (1C-1):**
   - Unit tests for: `hasUnlimitedResources` (`bankStock`, `refill`, rolling a 7 skips discard), `freeBuild` ignoring piece `supply`, `midgatan:resources` `add` vs `set`, solo creative setup (`allowSolo`), `audience` enforcement (`SANDBOX_FORBIDDEN`), and `creative` event log entries.
   - Add `e2e/creative.test.ts` (following `e2e/devtools.test.ts` conventions): PreLobby (`creativo`) → Creative Lobby (solo or with bot) → start match → perform player-facing edits (set/add resources, toggle `freeBuild` & `unlimitedResources`, adjust a live rule, choose a dice roll, erase a piece) → make normal moves (incl. `undo` on a creative edit) → verify edits hold and no page errors occur.

### Phase 1C-2 — Creative Online, Server Registration & Online Editing E2E (`clans-of-midgatan`)

1. **Server & Lobby Wiring:**
   - Register `creativeGame` alongside `midgatanGame` in `src/server/bame.ts` (`games: [midgatanGame, creativeGame]` **and** `runtime.bame.games.set(creativeGame.name, creativeGame)` inside `getServerBame()`).
   - Update `src/server/notifications.ts` so `onMove` resolves the match's game cleanly from `event.match.game` (`midgatanGame` vs `creativeGame`) instead of always calling `midgatanGame.prepareState`.
   - Update `enterOnlineLobby` (`src/app/online-lobby.ts`) to accept optional `game` (default `'clans-of-midgatan'`). `joinByCode` is already game-agnostic.
   - Update `AppFlow.tsx` and `LobbyScreen` so local creative mode offers **"Open online room"** (`"Abrir sala online"`), creating a `creativeGame.name` lobby with `{ ...config, creative: { editors: 'host', seats: 'all' } }` (clearing local bots with clear notice) and transitioning into `OnlineSession` / `OnlineMatchSession`.
   - Expose editor-permission toggle (`Host only` / `Everyone` → `config.creative.editors`) in `LobbyScreen` for online creative hosts.

2. **Online Session Wiring:**
   - Update `OnlineMatchSession.tsx` to detect active game (`midgatanGame` vs `creativeGame` via `lobby.game` / `isSandbox(state)`), bind `useMatch(activeGame, matchId)`, pass `buildingRules`, `unlimitedResources`, `boardPick`, and `CreativeDrawer` props to `MatchArena` (respecting `isEditor(state.sandbox, userId)`), and ensure `useMatchDevtools` supports `creativeGame` in dev.

3. **E2E Flow (`e2e/creative-online.test.ts`):**
   - Two independent browser contexts against the real server: host opens creative room → converts to online → guest joins by code/invite → host makes player-facing edits (verify guest receives log + state immediately, guest gets `SANDBOX_FORBIDDEN` when `editors` is `'host'`, and guest can edit cooperatively when `'all'`; verify `unlimitedResources` works for **both** host and guest) → both continue playing turns cleanly.

---

## 4. Verification Checklist (After Each Implementation Phase)

### In `bame`
(Use `;` in Windows PowerShell 5.1 instead of `&&`.)
```powershell
pnpm build; pnpm check; pnpm typecheck; pnpm test
```
Always run `pnpm build` before `packages/integration` or `clans-of-midgatan` tests because both import `@bame/*` via `dist/`.

### In `clans-of-midgatan`
```powershell
pnpm check; pnpm test; pnpm build
```
- `pnpm build` runs `scripts/check-bundle.mjs` (verify production bundle contains zero `@bame/devtools` or `debugSandboxMessages` markers).
- `pnpm check` runs `scripts/check-architecture.mjs` (verify `src/components/` never imports `@bame/devtools` or `src/devtools/*` outside session seams).
- Run `pnpm test:devtools` (plus the new `creative` and `creative-online` e2e tests; on Windows set `CHROMIUM_PATH` if needed) before considering changes to `MatchArena`, sessions, or sandbox complete.
