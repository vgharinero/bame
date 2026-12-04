# Track 1 — replay, `@bame/sandbox`, `@bame/devtools`: state and decisions

Tracks 1A (headless core, sandbox, devtools store) and 1B (`<bame-devtools>` UI, Midgatan composition and cleanup) are done and committed on `main` in both repos. Their implementation plans were removed after completion (see git history); this file keeps what later work needs. Next steps are in [BACKLOG.md](../../BACKLOG.md).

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
- Match scenarios: `defineScenario` fixtures in `src/game/scenarios/`. UI Lab previews: `src/devtools/scenarios/` (controls in `src/devtools/controls.tsx`, board drawings portalled to `.mg-tabletop`). They are wrapped in `ContentProvider` because the slot renders outside the arena; the `devtools` message namespace is registered on that provider's i18next instance.
- `LocalMatchSession` keys the arena by `scrub|live` and `revision` so dialogs and animations never outlive the view they came from, and resets the bots' loop-guard memory (`resetBotStepMemory`) when devtools replaces the match.
- Live settings in the Rules slot are `src/devtools/LiveSettings.tsx` (plain HTML, deliberately separate from the lobby's controls).

## Bugs found by driving the real app (2026-12-04, fixed)

Unit tests passed while these were broken; each now has a regression test or an explicit fix:

1. Scenarios never loaded (`matches.load` wrote a version that skipped numbers; storage requires +1).
2. Bots froze after a fork (loop guard remembered the same turn and state).
3. Scrubbing showed the live match's dialogs (arena presentation state survived the view swap).

## Known gaps

- Online seats show player ids, not names, in the Table tab.
- Action form field labels fall back to raw schema names (`first`/`second` on Roll); error codes show raw.
- Devtools chrome is English-only.
- Rules: resource-reserve fields with no value render empty with a disabled Apply.
- Entering scrub shows the turn-change announcement once.
- `MatchArena` still reads UI Lab previews (`useDevPreviews`) and sandbox options directly.
- Not verified in a browser: devtools on online matches, the Network tab's effect.
- About 40 CSS classes in Midgatan `src/styles/{primitives,game-ui,lobby}.css` were already unused before 1B.

## Testing notes

- Element tests run in happy-dom: dispatch pointer events with `composed: true` or window listeners won't see them. The pill tracks drags with window listeners (pointer capture retargets the click in real browsers).
- Browser checks: `playwright-core` with the cached Chromium in `~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome`, against `pnpm dev`. Board targets are canvas-overlaid buttons: click them through the DOM (`el.click()`). Devtools controls live in the element's shadow root; switches re-render asynchronously (click, then wait; Playwright `check()` fails).
- Stop the Midgatan dev server before `vite preview` (both open the same local storage file). The first dev load after a bame rebuild is slow.
- Flaky: Midgatan `src/app/pregame-draft.test.ts`, bame `packages/clients/vue/src/index.test.ts` (timer-based).
