# Track 1B — Devtools UI (`<bame-devtools>`) + Midgatan cleanup and composition

> **Implementation agent:** this file is self-contained. Read [track-1a-sandbox-devtools.md](./track-1a-sandbox-devtools.md) only for the APIs 1A built (`@bame/sandbox`, `@bame/devtools` store/network, `@bame/core/replay`); its decisions D1–D18 still hold unless overridden here.
> **Not in 1B:** Midgatan's player-facing **creative** mode (Track 1C) and **editing online matches** (deferred, §10). Do not build either; only respect the extension points in E2/E4.
> **Three deliverables of equal weight:** (1) the element, (2) the Midgatan composition of `@bame/sandbox` + `@bame/devtools`, (3) the Midgatan **cleanup** with its definition of done (§6). 1B is not finished while any §6 check fails.
> **Design gate:** after step 3 of §7 (element shell + Table tab, clickable in Midgatan), **stop and show the user** before building the other tabs (§4.6).

Repos:
- `/workspaces/bame` — engine monorepo (pnpm workspace, Biome, Vitest, TypeScript).
- `/workspaces/clans-of-midgatan` — first consumer; links bame packages via `link:../bame/packages/...`.

---

## 1. Goal

1. **bame:** ship `@bame/devtools/element`, a framework-free `<bame-devtools>` custom element (Shadow DOM) that any game (React, Vue, vanilla, canvas) mounts in development. It renders from the 1A building blocks: `listSandboxActions`/`listSandboxOptions` (edits, options), `createTimeline`/`forkMatch`/snapshots/`defineScenario` (time travel, repro states), `withNetworkSimulation` + the devtools store (network, busy, picking).
2. **Midgatan composition:** devtools in **every mode** (local, online) in **non-production builds**, absent from production bundles. Dev local matches run on the sandbox-wrapped game with **no preset**, so devtools can edit any local match while it plays exactly like production.
3. **Midgatan cleanup:** delete the bespoke drawer, the sandbox lobby mode and session, the 5 preview props, the sandbox CSS and UI strings; move the "UI Lab" previews into the devtools Scenarios tab; simplify `src/game/engine/sandbox/`. Lobby shows **online / local / creative** with *creative* **disabled** ("coming soon") until Track 1C.

## 2. Confirmed by the user

- 1B = devtools only; creative is Track 1C; online editing later (designed with multiplayer creative).
- Remove the `sandbox` lobby mode; show a disabled *creative* option.
- Previews move to the devtools Scenarios tab.
- Dev local matches start with the normal draft (no preset); *Quick start* is an explicit action.
- Escape hatch env var: `VITE_BAME_DEVTOOLS=0`.

## 3. Decisions (with justification)

**E1 — Dev-only, zero production cost.** Midgatan mounts devtools behind `import.meta.env.DEV` with dynamic imports (`@bame/devtools/element` and Midgatan's own `src/devtools/*`), so Vite drops them from production. bame keeps the element in a **subpath** so the store/network entry stays importable from tests and Node.

**E2 — Capability-based host adapter.** The element knows nothing about transports or games. The host passes a `DevtoolsHost`; each tab renders only when its capability exists:

| Capability | Enables | Midgatan local (dev) | Midgatan online (dev) |
|---|---|---|---|
| `view` (current `MatchView`, subscribe, viewer seat) | header, Table (read-only), Inspector | yes | yes |
| `sandbox` (`game`, `edit`) | Table controls, Actions, Rules | yes | no (1B) |
| `history` (full `Match`, `loadMatch`) | Timeline, snapshots, fork, scenarios loading | yes | no (clients never get `seed`/`history`) |
| `network` | Network | yes (simulated) | yes |
| slots `rules`, `scenarios` | game-rendered UI | yes | scenarios only |

Online editing later = the host passes `sandbox`/`history` for online matches. No element change.

**E3 — Dev local matches run on the sandbox-wrapped game, no preset.** 1A's D6 guarantees no rule changes while plugin options are off (`mode-building.test.ts` asserts parity). The preset (paused bots, unlimited resources, free building, out-of-turn) is removed from plugin setup; the quick start becomes `midgatan:quick-start` (available during setup phases). `VITE_BAME_DEVTOOLS=0` makes dev local matches use plain `midgatanGame`. Dev local matches are named `clans-of-midgatan-sandbox`; local resume only resumes matches from the same kind of build (dev only; document it).

**E4 — Online in 1B: inspector + network simulation only.** See §10 for what online editing needs later.

**E5 — Framework-free element in Shadow DOM.** Plain DOM + a tiny render helper; no React/Vue/Tailwind; scoped CSS (§4). Depends on `@bame/core` and `@bame/sandbox` only.

**E6 — Labels resolved by the host.** Devtools chrome is English-only. Action/option labels (`string | MessageReference`) go through `host.translate`; fallback to the key.

**E7 — Forms from field descriptors.** `number` → number input (min/max); `boolean` → switch; `text` → input; `choice` → select; `list` → multi-select; `target: 'player'` → seat select (`multiple` → seat checkboxes); **other targets** → pick on board (E8); raw-schema actions (`fields: null`) → JSON textarea. Optional fields with a player target show "(me)" as the empty choice. Errors from `edit` render inline under the form (code + params, translated if the host can).

**E8 — Board picking is a host contract.** `store.pick(actionId)` → pick pill; the host board reads `snapshot.activeTool` and on click calls `edit(activeTool, { [field]: targetId })` for the action's single non-player target field; non-`continuous` actions then `endPick()`. Midgatan replaces `sandbox.erase`/`onErase` with a generic `devPick` prop.

**E9 — One busy signal.** `store.setBusy(source, busy)` from the arena (animations), devtools (picking/scrubbing/scenario previews); bots run only while `!snapshot.busy`.

**E10 — Timeline is a read-only preview; fork/import/scenarios replace the match explicitly** through `host.history.loadMatch(match)`. Auto-playback (play/pause, speed) included.

**E11 — Core: `matches.load(match)` + `matches.getFull(id)`** on `createBame`, opt-in with `allowMatchLoad: true` (servers never enable it). `load` validates like `restoreMatch`, stores (create or overwrite) and publishes views to subscribers as after a move. Disabled → `BameError` `MATCH_LOAD_DISABLED`.

**E12 — Slots for game UI.** `<slot name="scenarios">` (Scenarios tab) and `<slot name="rules">` (bottom of Rules tab, for game-specific live settings such as Midgatan's `LiveSettings`). Game UI in slots keeps the game's own CSS (light DOM).

**E13 — Lobby: `online | local | creative(disabled)`.** `GameMode = 'online' | 'local' | 'creative'`; *creative* renders disabled with "coming soon" in every build; `AppFlow` refuses to start it; stored drafts `'sandbox'`/`'creative'` map to `'local'`.

**E14 — Midgatan sandbox engine simplification** (deferred from 1A; bame's plugin API unchanged): one Midgatan plugin whose hooks loop over the match's rule-kit modules (already dependency-ordered); module actions registered statically and gated by `available` ("module enabled"); delete `modulePlugin`, `dependencyOrder`, the lifecycle plugin, `ENGINE_PLUGIN_IDS`, `tools.ts`; merge `settings.ts`/`reset.ts`/`view.ts`/`game.ts` into `plugin.ts`; keep `setup.ts` (quick start) and `types.ts`.

**E15 — No game concepts in bame.** No resources/dice/robber/awards in `@bame/devtools`.

**E16 — Authored scenarios use core `defineScenario`.** Besides visual previews, the Scenarios tab lists Midgatan **match scenarios** (pure data: config + seed + moves incl. `sandboxEdit`s), e.g. "Robber on 7 with two discarders", "Contested longest road", "Seafarers cloth endgame". Loading one = `runScenario` → `history.loadMatch`. They double as regression fixtures (`runScenario` in tests).

## 4. UX specification

### 4.1 States

```
 minimized pill            open panel (bottom-right)                        pick pill                         scrub bar
┌──────────────────┐      ┌──────────────────────────────────────────┐     ┌──────────────────────────────┐  ┌───────────────────────────────────────────┐
│● Bame · ⏸ · 2 ⚑ │      │● Bame  local · turn 7 · b's turn   _ ⤢ ✕ │     │⌖ Erase piece — click board  │  │◀ ▶ ⏵  ●────────○──────── 14/31  Live ✕ │
└──────────────────┘      │Table Actions Rules Timeline Network Scen.│     │               [Done] [Esc]   │  └───────────────────────────────────────────┘
 ● green = live           ├──────────────────────────────────────────┤     └──────────────────────────────┘
 ⏸ = paused bots          │ (tab content, max 420×520px, scrolls)    │
 2 ⚑ = active overrides   └──────────────────────────────────────────┘
```

- Pill: click opens; drag snaps to the nearest of 4 corners (persisted); badge shows paused / step budget / overrides / offline. Overrides badge has a 1-click reset.
- Panel anchored to the pill's corner; `_` minimizes, `⤢` toggles a taller panel, `✕` minimizes (devtools never unmount on their own).
- `Shift+D` toggles open/minimized (verified free in Midgatan); `Esc` cancels pick/scrub, then minimizes.
- The panel never covers the board while picking or scrubbing (collapses to pill / bar).

### 4.2 Tabs

```
Table                                         Actions                                     Rules
┌──────────────────────────────────────────┐  ┌────────────────────────────────────────┐  ┌──────────────────────────────────────┐
│ Bots  [⏸ Pause] [Step 1]   budget 0      │  │ Filter actions…                         │  │ Sandbox                              │
│ Seat  View  Control  Turn                │  │ ▾ Sandbox                               │  │  [■] Paused                          │
│ a ●   ◉     [■]      ▶ now               │  │   Take turn      Control seats   Step   │  │ midgatan                             │
│ b 🤖  ○     [□]      [Take turn]         │  │ ▾ midgatan                              │  │  [□] Unlimited resources             │
│ c 🤖  ○     [□]      [Take turn]         │  │   Roll ▸  Phase ▸  Resource ▸  Erase ⌖  │  │  [□] Free building                   │
│ ▸ Inspector (view JSON, turn, result)    │  │ ▾ seafarers                             │  │  [□] Out of turn                     │
└──────────────────────────────────────────┘  │   Set cloth ▸                           │  │ ── game settings (slot "rules") ──   │
                                              │ ┌ Roll ───────────────────────────────┐ │  │  <Midgatan LiveSettings>             │
                                              │ │ First [3]  Second [4]      [Apply]  │ │  └──────────────────────────────────────┘
                                              │ │ ✗ TAKE_TURN_TO_ROLL                 │ │
                                              │ └─────────────────────────────────────┘ │
                                              └────────────────────────────────────────┘
Timeline                                      Network                                     Scenarios
┌──────────────────────────────────────────┐  ┌────────────────────────────────────────┐  ┌──────────────────────────────────────┐
│ ⏵ Play  speed [500ms]  [Scrub]           │  │ Latency      [────●──] 400 ms           │  │ Match scenarios                      │
│ #31 b performAction base:pass   now      │  │ Fail next    [2] saves                  │  │  Robber on 7, two discarders [Load] │
│ #30 a sandboxEdit midgatan:roll          │  │ [□] Offline                             │  │  Contested longest road     [Load]  │
│ #29 a build road e12                     │  │ Presence  a ● online  b ○ away  c ✕ off │  │ Previews (slot "scenarios")          │
│ Diff #29→#30: dice [2,3]→[3,4] …         │  │ [Reset network]                         │  │  <Midgatan dice/steal/HUD … tools>  │
│ [Fork here] [Export] [Import] [Check ✓]  │  └────────────────────────────────────────┘  └──────────────────────────────────────┘
└──────────────────────────────────────────┘
```

- **Table:** seats (avatar, bot/human, connection), *View* = which seat the host renders (`host.view.setPlayerId`), *Control* = `sandbox:control`, *Take turn* = `sandbox:takeTurn {exclusive: true}` (and view switches to that seat), Pause/Step = `sandbox:pause`/`sandbox:step`. Inspector: collapsible JSON of the current view + turn.
- **Actions:** grouped by plugin (built-ins first), filter box, unavailable actions greyed with the rejection code as tooltip; one expanded form at a time; pick actions show `⌖`.
- **Rules:** `listSandboxOptions` switches (`sandbox:option`), then the `rules` slot.
- **Timeline:** newest first; click = scrub to that step (bar mode); diff of the selected step vs previous; Fork/Export/Import/Check (replay consistency) buttons.
- **Network:** 1A override keys only.
- **Scenarios:** host-provided match scenarios (E16) + `scenarios` slot.

### 4.3 Visual style
Dark neutral surface (`#111`/`#1a1a1a`), 1px `#2a2a2a` borders, 12–13px system UI font, monospace for ids/JSON, one accent color for live/active, native controls restyled minimally, no animations beyond 120ms opacity/transform, respects `prefers-reduced-motion`. Max 420px wide; never steals focus from the game unless the user interacts with it.

### 4.4 Accessibility
Pill and tabs are buttons with labels; panel is a `role="dialog"` (non-modal) with focus kept inside only while interacting; all actions keyboard-reachable.

### 4.5 What the element never does
Render game boards, interpret target kinds, translate game strings itself, or decide bot policy.

### 4.6 Design gate
After §7 step 3, run Midgatan in dev and present the pill, panel, Table tab and pick pill to the user (screenshots or the running app). Adjust this spec with their feedback **before** building the remaining tabs.

## 5. Midgatan composition (how both packages are used)

### 5.1 Layout

```
src/game/engine/sandbox/      plugin.ts (single plugin, E14), setup.ts (quick start), types.ts
src/game/scenarios/           *.ts — defineScenario fixtures (E16), pure data, also used by tests
src/devtools/                 dev-only, dynamically imported (E1)
  store.ts                    one createDevtoolsStore({ storage: localStorage }) per page
  runtime.ts                  withNetworkSimulation(localBame / online client, store)
  host.ts                     createLocalHost(...), createOnlineHost(...) → DevtoolsHost
  DevtoolsMount.tsx           mounts <bame-devtools>, portals into slots, unmounts on leave
  scenarios/                  former UI Lab previews (dice, phase, steal, cards, dialogs, HUD, history)
  preview-context.tsx         DevPreviewContext (replaces the 5 MatchArena preview props)
```

`scripts/check-architecture.mjs` does not restrict top-level `src/` folders today (verified), so `src/devtools/` needs no exception. Add one rule there: `src/game/**` never imports `src/devtools/**`.

### 5.2 Wiring (target code shape)

```tsx
// src/components/session/LocalMatchSession.tsx
const game = DEVTOOLS ? sandboxGame : midgatanGame;      // DEVTOOLS = import.meta.env.DEV && VITE_BAME_DEVTOOLS !== '0'
const match = useLocalMatch(game, { config, players, autoSwitchSeat: false });
const dev = useDevtools(DEVTOOLS && {                     // lazy: imports src/devtools on first use
  kind: 'local', game, matchId: match.matchId, moves: match.moves,
  viewer: [userId, setUserId], runtime: localBame,
});
const botsEnabled = status === 'active' && !acting && !dev.busy;   // dev.busy = store snapshot busy (arena busy included)
return <>
  <MatchArena … devPick={dev.pick} onPresentationBusyChange={dev.setArenaBusy} />
  {dev.mount}                                             // <DevtoolsMount/> or null
</>;
```

```ts
// src/devtools/host.ts (local)
export function createLocalHost({ game, matchId, moves, viewer, runtime, translate }): DevtoolsHost {
  return {
    view: { get, subscribe, playerId: () => viewer[0], setPlayerId: viewer[1] },
    sandbox: { game, edit: (id, payload) => moves.sandboxEdit(id, payload) },
    history: {
      game,
      getMatch: () => runtime.bame.matches.getFull(matchId),
      loadMatch: (m) => runtime.bame.matches.load({ ...m, id: matchId }),
    },
    network: true,
    scenarios: midgatanScenarios,   // E16: { id, label, scenario }[]
    translate,
  };
}
```

Online: `createOnlineHost` returns `{ view, network: true, translate }` (+ scenarios slot only).

### 5.3 Using every 1A building block (checklist)

| Building block | Used by |
|---|---|
| `createSandboxGame` + Midgatan plugin | dev local matches (E3) |
| built-ins `pause/control/takeTurn/step/option/configure` | Table + Rules tabs |
| `listSandboxActions` / `listSandboxOptions` | Actions / Rules tabs |
| plugin options (`unlimitedResources`, `freeBuild`, `outOfTurn`) | Rules tab switches |
| `createDevtoolsStore` (busy, pick, scrub, overrides, corner, tab) | element + `useBotTurn` + board picking |
| `withNetworkSimulation` | Network tab, local and online |
| `createTimeline`, `diffState`, `forkMatch` | Timeline tab |
| `exportSnapshot` / `importSnapshot` | Timeline Export/Import |
| `defineScenario` / `runScenario` | Scenarios tab + tests (E16) |
| `checkReplayConsistency` | Timeline "Check" button + tests |
| `matches.load` / `getFull` (E11) | history capability |

## 6. Midgatan cleanup — inventory and definition of done

### 6.1 Delete

| Path | Lines (approx.) |
|---|---|
| `src/components/sandbox/SandboxTools.tsx` + test | 1,265 |
| `src/components/sandbox/OnlinePreviewTool.tsx` + test (→ Network tab) | 293 |
| `src/components/session/SandboxMatchSession.tsx` + test | 363 |
| `src/game/engine/sandbox/tools.ts`, `settings.ts`, `reset.ts`, `view.ts`, `game.ts` (merged, E14) | ~120 |
| `src/styles/sandbox.css` (keep only what moved previews need, in `src/devtools/scenarios/scenarios.css`) | ~578 |
| drawer-only i18n keys in `components/match/messages/{en,es}.ts` (`sandbox.*` — 174 per language today) | ~300 |
| `src/app/modes.ts` sandbox gating (replaced by creative flag) | — |

### 6.2 Move (and trim)
`DicePreviewTool`, `PhasePreviewTool`, `StealPreviewTool`, `CardsPreviewTool`, `DialogsPreviewTool` (+ test), `HudPreviewTool` → `src/devtools/scenarios/`. Remove their drawer coupling (`onBusyChange` → `store.setBusy`, preview props → `DevPreviewContext`). Strings they still use move to a `devtools` i18n namespace (English-only is acceptable).

### 6.3 Modify
- `MatchArena.tsx`: remove the `sandbox` prop (`erase`, `onErase`, `controls`, `unlimitedResources`, 5 previews); add `devPick` and read `DevPreviewContext`.
- `src/test/arena.tsx`: drop the `sandbox` prop wiring.
- `LocalSession.tsx`, `AppFlow.tsx`, `app/types.ts`, `app/configuration-summary.ts`, `LobbyModeToggle.tsx`, `PreLobbyScreen.tsx`, `pregame-draft.ts`: no `'sandbox'` mode; `'creative'` disabled (E13).
- `LiveSettings.tsx`: generalize from `SandboxView` to any state with live settings; rendered in the Rules slot.
- `DefinitionAction.tsx`: remove the SandboxTools/"Inventario" comments.
- `useBotTurn` callers: gate on devtools busy (E9).
- `src/game/README.md`, `src/game/AGENTS.md`: devtools section; no sandbox lobby mode.

### 6.4 Keep (by design)
`sandboxDice`/`sandboxBuild` log events and their presentation (still produced by editor actions); `resource-flight.ts` handling of pure resource edits; engine comments that describe the sandbox capability; `game/engine/sandbox/{plugin,setup,types}.ts`; module `sandbox/` folders.

### 6.5 Definition of done (all must hold; report each)
1. `rg -n "SandboxMatchSession|SandboxTools|OnlinePreviewTool|sandbox-panel|mode === 'sandbox'|'sandbox' as GameMode" src` → no results.
2. `src/styles/sandbox.css` no longer exists; `rg -n "\.sandbox-" src/styles` → no results.
3. `MatchArena` has no `sandbox` prop; `rg -n "sandbox=" src/components` → no results.
4. No unused `sandbox.*` keys in `components/match/messages/*`. `src/i18n/catalog-coverage.test.ts` does **not** detect unused keys today (verified): add that check (scoped to the `match` namespace at least) as part of 1B.
5. `src/game/engine/sandbox/` contains exactly `plugin.ts`, `setup.ts`, `types.ts`.
6. Net Midgatan diff (excluding tests and lockfile) removes at least **2,000 lines** (`git diff --shortstat`), report the number.
7. Production build: `! grep -rl "bame-devtools\|withNetworkSimulation\|DevPreviewContext" dist/assets`.
8. No dead exports: every file under `src/devtools/` is reachable from `DevtoolsMount`/`useDevtools`.

## 7. Implementation order

bame:
1. Core `matches.load`/`getFull` behind `allowMatchLoad` + tests.
2. Store additions: `timeline.playing/speedMs` (`play`, `pause`, `setSpeed`), persisted `panelTab` (`setTab`) + tests.
3. Element shell (pill/panel/pick pill/scrub bar, corners, keyboard, styles) + **Table tab** + host types; Midgatan: minimal `src/devtools/` wiring for local matches. **Design gate (§4.6).**
4. Actions tab (E7/E8), Rules tab + `rules` slot, Timeline tab (E10), Network tab, Scenarios tab + slot (E16).
5. README for `@bame/devtools` (element, host adapter, Risk example with `mountDevtools`), root README.

Midgatan (after the gate):
6. E14 engine simplification + preset removal + `midgatan:quick-start`; keep sandbox tests green (tests that relied on the preset set options or call quick start explicitly).
7. Composition (§5): runtime wrapping, local/online hosts, `DevtoolsMount`, busy gating, `devPick`.
8. Previews → `src/devtools/scenarios/` + `DevPreviewContext`; 2–3 `defineScenario` fixtures under `src/game/scenarios/` with tests.
9. Lobby (E13), then cleanup §6 until every definition-of-done check passes.
10. Docs.

Tests: element behavior with happy-dom (clicks call `edit` with the right payload, tabs hidden without capabilities, pick flow, scrub flow, overrides badge reset); Midgatan: local session with devtools host (mocked dynamic import) edits and bot gating; scenarios load and replay consistently; lobby creative disabled; production-mode render has no devtools.

## 8. API shapes

### 8.1 `@bame/devtools/element`

```ts
export interface DevtoolsHost {
  view: {
    get(): MatchView<unknown> | null;
    subscribe(listener: () => void): () => void;
    playerId(): string | null;
    setPlayerId?(id: string): void;          // "View" column in Table
  };
  sandbox?: { game: object; edit(id: string, payload?: unknown): Promise<EditOutcome> };
  history?: { game: Game<any, any, any, any>; getMatch(): Promise<Match | null>; loadMatch(match: Match): Promise<void> };
  network?: true;
  scenarios?: readonly { id: string; label: string; scenario: Scenario }[];   // E16
  translate?(label: string | MessageReference): string;
}
type EditOutcome = { ok: true } | { ok: false; code: string; params?: Record<string, unknown> };

export function defineDevtoolsElement(tagName?: string): void;               // idempotent
export function mountDevtools(o: { store: DevtoolsStore; host: DevtoolsHost; parent?: HTMLElement }):
  { element: HTMLElement; setHost(host: DevtoolsHost): void; destroy(): void };
```

### 8.2 `@bame/devtools` store additions — §7 step 2.

### 8.3 `@bame/core`

```ts
createBame({ ..., allowMatchLoad?: boolean });
bame.matches.load(match: Match): Promise<void>;
bame.matches.getFull(matchId: string): Promise<Match | null>;
```

## 9. Verification (all must pass)

- `cd /workspaces/bame && pnpm check && pnpm build:all && pnpm typecheck && pnpm test`
- `cd /workspaces/clans-of-midgatan && pnpm check && pnpm test && pnpm build`
- Every §6.5 check, reported one by one with output.
- Manual (dev server; report what you checked): pill in 4 corners; local match: take turn, pause/step a bot, roll via Actions, erase by picking, scrub + fork, export → import, load a scenario, toggle unlimited resources; online match: inspector + offline simulation; creative shown disabled; production preview build shows no devtools.
- Report exact failures. **Do not commit unless the user asks.**

## 10. Out of scope / later

- **Track 1C — Creative mode:** curated plugin (which edits are "game" vs "dev"), playable UX inside the arena (not the devtools panel), local first, multiplayer later. Needs product design.
- **Online editing (with 1C multiplayer):** server registers the sandbox game (env- or lobby-gated), lobby start picks it, editor policy via `state.sandbox.editors` (host-only for creative), guarded full-history endpoint for timelines. Devtools need no change (E2).
- Scenario fast-forward via bots; typed per-game override schemas.
