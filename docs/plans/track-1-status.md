# Track 1 — replay, `@bame/sandbox`, `@bame/devtools`: state and decisions

Tracks 1A (headless core, sandbox, devtools store), 1B (`<bame-devtools>` UI, Midgatan composition and cleanup), 1H1 (tests that catch real breakage) and 1H2 (`MatchArena` without dev code) are done on `main` in both repos. Their implementation plans were removed after completion (see git history); this file keeps what later work needs. Next steps are in [BACKLOG.md](../../BACKLOG.md).

## Layering (keep it)

*If it must be in the match history, it is **sandbox**; if it should vanish when the tab closes, it is **devtools**; if it is a fact about any match, it is **core/replay**.*

- A forced dice roll is a sandbox edit (a replay must reproduce it). A simulated disconnect is devtools. "State at move 120" is core/replay.
- `@bame/devtools` holds dev-only logic (UI store, network simulation, the panel), never game logic or game concepts.
- `@bame/sandbox` is shippable: it is the base for Midgatan's future player-facing **creative** mode. Devtools are dev-only in every mode and never ship.

## Decisions still in force

- **One move:** every edit is `sandboxEdit(id, payload)`, a free move (never counts toward or ends the turn unless it returns a directive). Built-in ids are `sandbox:*`; plugin ids are `<namespace>:<name>`.
- **No rule changes by default:** the wrapper changes nothing until a plugin option is turned on (`mode-building.test.ts` asserts parity in Midgatan).
- **State:** `state.sandbox = { paused, controlled, editors, stepBudget, plugins, options }`. `controlled` and `editors` are lists so several humans (online, hot seat) work. Plugin option keys are unique across composed plugins.
- **Turn order** is the engine's: `isTurnAllowed` (core) is the only turn rule, used by the engine, `@bame/vanilla` `checkMove` and contract tests. `turn.allowOutOfTurn` may be a function; a sandbox plugin's `allowOutOfTurn` hook becomes that policy. The sandbox only adds the pause gate.
- **Actions** see a `SandboxActionView` (`playerId`, `players`, `state`, `turn`, `status`); payloads use core field builders; labels are `Text` (`string | MessageReference`).
- **Plugins** are gated per config once at setup (`state.sandbox.plugins`) and composed per module (`composeSandboxPlugins`). Hooks are generic (`reset` tags are free-form).
- **Replay:** one path in core (`initialMatch`, `applyRecord`, `applyRecords`). `createTimeline` skips moves that no longer apply and lists them in `broken`; `timeline.fork(step)` / `forkMatch` branch exactly what the timeline shows. Snapshots hold the log, raw state and the match `createdAt`; import replays first, falls back to raw state. Scenario steps are `[playerId, move, ...args]`.
- **Match loading (dev only):** `createBame({ allowMatchLoad: true })` enables `matches.getFull(id)` / `matches.load(match)`. `load` validates like `restoreMatch` and stores the match as the **next version** of the existing one. Servers never enable it.
- **Devtools host is capability-based** (`view` required; `sandbox`, `history`, `network`, `scenarios`, `translate` optional; tabs appear per capability). `useDevtools` (React) takes the same capability shapes. `runtimeHistory(game, runtime.matches, matchId)` builds `history`. Online editing later = the host passes `sandbox`/`history` for online matches; the element needs no change.
- **Devtools in Midgatan:** dev builds only (`import.meta.env.DEV`, `VITE_BAME_DEVTOOLS=0` disables), in every mode. Dev local matches run on `sandboxGame` (registered only when devtools are on; `/* @__PURE__ */`, so production bundles contain neither sandbox nor devtools). Lobby shows `online / local / creative`, creative disabled ("coming soon").
- **Slots:** game UI renders in the Rules and Scenarios tabs through `slot="rules"` / `slot="scenarios"` and gets the panel's styles; use plain elements there, not the game's design system (owner's request).

## Midgatan specifics

- `midgatan:quick-start` replaces the old presets; each module adds its setup through its `sandbox.quickStart` hook. Tests use `quickStartSim` (`src/game/tests/sandbox.ts`).
- Match scenarios: `defineScenario` fixtures in `src/game/scenarios/`. UI Lab previews: `src/devtools/previews/` (controls in `src/devtools/controls.tsx`, board drawings portalled to `.mg-tabletop`). They are wrapped in `ContentProvider` because the slot renders outside the arena; the `devtools` message namespace is registered on that provider's i18next instance.
- **Production components hold no dev code.** `MatchArena` and its children never read devtools; the two match sessions are the only seam and import only the `src/devtools` index (`scripts/check-architecture.mjs` enforces it). Dev behaviour arrives as ordinary arena props: `dev.present(live)` returns the arena's inputs (`state`, `turn`, `canMove`, `moves`, `error`, `notifications`) plus `key` (`live | scrub | preview`) and `animate`. A scrubbed step or a UI Lab preview is read-only (`canMove` false, inert moves; a HUD scenario may offer only the roll) and still (`animate={false}`: no roll, phase, steal or victory presentations). Previews are data on the shown view: HUD scenarios and sample history replace it, ticker samples append log entries, a production sample is the view after a producing roll (shown unrolled first, so the arena's resource flights animate it like a real roll). Notifications are always a controlled feed (`useMatchNotifications` in the session); the history preview swaps in its own. Sandbox-dependent arena behaviour comes from the session (`buildingRules`, `unlimitedResources`, `boardPick`). Local-match URL overrides and the dev game come from `useLocalMatchOverrides(roster)` (`src/devtools/local-match.ts`).
- `LocalMatchSession` keys the arena by `live|scrub|preview` and `revision` so dialogs and animations never outlive the view they came from, and passes `revision` as the bots' `resetKey` (`useBotTurn`); its `runStep` forwards it to `runBotStep` as `generation`, so the loop guard starts over when devtools replaces the match.
- Live settings in the Rules slot are `src/devtools/LiveSettings.tsx` (plain HTML, deliberately separate from the lobby's controls).

## Bugs found by driving the real app (2026-12-04, fixed)

Unit tests passed while these were broken; each now has a regression test or an explicit fix:

1. Scenarios never loaded (`matches.load` wrote a version that skipped numbers; storage requires +1).
2. Bots froze after a fork (loop guard remembered the same turn and state).
3. Scrubbing showed the live match's dialogs (arena presentation state survived the view swap).
4. A dev local match never ended: the sandbox game's moves never declared a winner (true since before 1A), unlike production. Now they do; "Never end" is an opt-in sandbox option.

## Known gaps

- Online seats show player ids, not names, in the Table tab.
- Action form field labels fall back to raw schema names (`first`/`second` on Roll); error codes show raw.
- Devtools chrome is English-only.
- Rules: resource-reserve fields with no value render empty with a disabled Apply.
- Not verified in a browser: devtools on online matches, the Network tab's effect.
- About 40 CSS classes in Midgatan `src/styles/{primitives,game-ui,lobby}.css` were already unused before 1B.

## Testing notes

- **Policy: keep it lean.** Unit tests by default. bame integration tests (`packages/integration`) only for flows that cross packages. Midgatan e2e (`e2e/`) only for critical paths a human would otherwise check by hand, about 5 flows in total (list in BACKLOG, Track 1). When a bug escapes, add its regression test at the cheapest layer that would have caught it.
- **Run Midgatan `pnpm test:devtools` before committing changes to sessions (`src/components/session/`), `MatchArena`, devtools (`src/devtools/`, `@bame/devtools`) or the sandbox (`src/game/engine/sandbox/`, `@bame/sandbox`).** It isn't part of `pnpm test`.

- Element tests run in happy-dom: dispatch pointer events with `composed: true` or window listeners won't see them. The pill tracks drags with window listeners (pointer capture retargets the click in real browsers).
- Browser checks: `playwright-core` with the cached Chromium in `~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome`, against `pnpm dev`. Board targets are canvas-overlaid buttons: click them through the DOM (`el.click()`). Devtools controls live in the element's shadow root; switches re-render asynchronously (click, then wait; Playwright `check()` fails).
- Stop the Midgatan dev server before `vite preview` (both open the same local storage file). The first dev load after a bame rebuild is slow.
- **Midgatan browser tests:** `pnpm test:devtools` (`e2e/`, own Vitest config, not in `pnpm test` / `test:all`), about 70 s for both flows. Each file starts Vite on a free port from a temporary working directory (its own `.bame-data`), or reuses `MIDGATAN_URL`; `CHROMIUM_PATH` overrides the browser.
  - `e2e/devtools.test.ts` (about 20 s): local match → quick start → play a turn → Timeline Check → scrub (no live dialogs) → fork at #3 (bots resume) → export/import → every scenario → Rules free build → board pick erase → no page errors.
  - `e2e/full-game.test.ts` (about 45 s): lobby → local match with `?seed=e2e-full-game&autoplay&botDelay=0` (dev-only URL params, `src/devtools/local-match.ts`: fixed match and bot seeds, bots on every seat, no think time), victory target 5 through the pregame draft, animations off → the bots play until the result dialog shows a winner. The same seed gave the same result on every run. The time is render cost in the dev build (main thread about 70% busy), not delays.
  - Screenshots of failed steps are kept in a temporary folder printed in the output. Don't rebuild bame while it runs (the app imports bame's `dist/`, which `pnpm build` deletes first).
- **No rule changes by default:** with default options a sandbox match (every dev local match) ends like a production one. "Never end" (sandbox option `endless`, Rules tab, off by default) is the opt-in that stops moves from declaring a winner. Every path to a result in normal play goes through `wrapMove`'s final `checkVictory`: build, playCard and performAction, including results set by hooks inside the move (the seafarers cloth victory in `afterTurn`); the sandbox overrides exactly those three and passes `undo` and `setTradeAvailability` through unchanged (neither can produce a result). Sandbox edits never declare a winner. Tests: `mode-building.test.ts` (same move set as the game plus `sandboxEdit`; a 464-move bot game replayed on the sandbox ends on the same move with the same result; endless on/off), `modules.test.ts` (module building, on/off), `sandbox-lifecycle.test.ts` (with Never end on, undo survives).
- **Bot loop guard after a replaced match:** `runBotStep({ generation })` is part of the guard's memory key (a new generation starts empty, like a new turn). The bot turn controller (`@bame/vanilla`, `useBotTurn` in React/Vue) only reschedules when `resetKey` changes and hands it to `runStep`; it doesn't depend on `@bame/bot` and can't know which memory a step uses.
- **bame cross-package tests** live in the private workspace package `packages/integration` (`bame-integration`, never published): runtime + sandbox + devtools history + `@bame/bot` + the `@bame/vanilla` bot controller. They import other packages through `dist/`, like every bame test, so run `pnpm build` first after source changes.
- Never `vi.spyOn` storage methods (instance or `Storage.prototype`): happy-dom binds a storage method onto the instance the first time it is read, so a mock seen then stays bound after `vi.restoreAllMocks()` and leaks into later files in non-isolated projects. That was the Midgatan `pregame-draft` "flake" (it failed only when `usePlayerIdentity.test.tsx` ran before it in the same worker). Midgatan tests use `blockStorage()` (`src/test/storage.ts`, a stubbed global); `scripts/check-architecture.mjs` rejects storage spies.
- The bame Vue/React hook tests flaked on a real bug: `createResponseWindowStore` read `Date.now()` when its timeout fired; Node timers can fire 1 ms early, leaving `expired` false forever. The timeout now counts as the deadline.
