# Track 1B — handoff (state after the first commit)

Continues [track-1b-devtools-ui.md](./track-1b-devtools-ui.md). This file records what was built, where it deviates from the plan, and what is still open. Both repos are committed on `main`.

## Status

| Area | State |
|---|---|
| `@bame/devtools/element` `<bame-devtools>` (lit-html, Shadow DOM) | Done: pill, panel, pick pill, scrub bar; tabs Table, Actions, Rules, Timeline, Network, Scenarios |
| `@bame/devtools/react` `useDevtools` | Done (mirrors `@bame/board/react`; BACKLOG line on framework exports) |
| Midgatan composition (`src/devtools/`) | Done: local + online matches, dev builds only, `VITE_BAME_DEVTOOLS=0` disables |
| Midgatan cleanup (§6) | Done except DoD 6 (line target), see below |
| Manual checklist (§ tests) | Done in Chromium (Playwright), all items pass |

Checks at commit time: bame `pnpm check` clean (11 lint warnings that predate 1B, in core/server-node tests), 504 tests pass; Midgatan `pnpm check` clean, 929 tests pass, `pnpm build` ok.

## Definition of done (§6.5)

1–5, 7, 8 pass. **6 does not:** net Midgatan diff excluding tests and lockfile is **−1,944** (target −2,000; tests −349). Undecided: about 40 CSS classes in `src/styles/{primitives,game-ui,lobby}.css` were already unused before 1B; deleting them would pass DoD 6 but is unrelated cleanup. Ask the owner before doing it.

## API added beyond the plan

- **Core:** `createBame({ allowMatchLoad: true })` enables `matches.getFull(id)` / `matches.load(match)` (validate, replace under the same id with a newer version, notify). Local runtimes only; documented in the core README.
- **`useDevtools` binding:** `{ busy, pick, preview, revision, setArenaBusy, mount }`.
  - `preview` is the scrubbed step's view: render it instead of the live view and block moves.
  - `revision` increments when devtools replaces the match (fork, import, scenario). Use it as the board's React `key`: Midgatan's arena held a dice roll "pending" forever after an import because its presentation state outlived the history.
- **Slot styling:** the element installs one document stylesheet (`style#bame-devtools-slotted`) that applies its control styles to `bame-devtools > [slot]` content: plain `button` (`primary`, `ghost`, `active`), `input`, `select`, `textarea`, `fieldset`/`legend`, `h3`, `p`, and the classes `row`, `grid`, `field`/`label`, `check`, `switch`, `muted`, `mono`, `notice`, `error`. Game tools in slots should use plain elements, not their own design system (owner's request).
- **Host `translate`:** Midgatan resolves `ns:key` labels with the match's game translator, then falls back to every installed module's catalog. Actions of modules a match doesn't enable are listed as unavailable (`MODULE_DISABLED`, per E14) and still need names.

## Midgatan decisions worth knowing

- Dev local matches run on the sandbox-wrapped game. `local-bame.ts` registers `sandboxGame` only when devtools are on, and `sandboxGame` is `/* @__PURE__ */`, so production bundles don't contain `@bame/sandbox`.
- The `midgatan:quick-start` sandbox action replaces the old presets; module setup lives in each module's `sandbox.quickStart` hook. Tests use `quickStartSim` in `src/game/tests/sandbox.ts`.
- Scenarios are `defineScenario` fixtures in `src/game/scenarios/` (robber discard, full hand, seafarers cloth race), built from the current seats.
- UI Lab previews live in `src/devtools/scenarios/`:
  - Their controls use `src/devtools/controls.tsx` (plain HTML).
  - What they draw on the board is portalled to `.mg-tabletop` (`tabletop()`) and keeps the game's look.
  - `scenarios.css` holds only that tabletop CSS (anchors and the cards gallery).
- Gotchas behind the preview wiring:
  - Previews are wrapped in `ContentProvider` because the slot renders outside the arena.
  - `ContentProvider` creates its own i18next instance, so the `devtools` message namespace is registered on the instance in use (`DevtoolsMessages`).
- Live settings (Rules slot) are `src/devtools/LiveSettings.tsx` (plain HTML); the lobby keeps its own setting controls.
- Lobby: the `sandbox` mode is gone; `creative` is listed but disabled ("coming soon"); stored drafts naming either open as local (`app/modes.ts`).
- Removed as unused: 221 match message keys per language, including 48 that weren't sandbox keys. A new test fails on unused keys in the match catalog.

## Known gaps / next steps

- Online seats show player ids, not display names, in the Table tab.
- Action form field labels are raw schema names (for example `first`/`second` on Roll).
- Timeline/Scenarios notices ("Imported …") persist when switching tabs.
- Rules: "· Reserva de recursos" fields with no value render empty with a disabled Apply.
- DoD 6 decision above.
- Owner said there is "much to work on" in the devtools UI; no further direction recorded yet.

## Testing notes

- Element tests run in happy-dom: dispatch pointer events with `composed: true` (real ones are) or window listeners won't see them.
- Pointer capture retargets the click away from the pill's button in real browsers but not in happy-dom. The pill tracks drags with window listeners and never captures.
- Manual checks used `playwright-core` with the cached Chromium in `~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome`. Stop the Midgatan dev server before `vite preview`: both open the same local storage file ("Storage file already has an active writer"). The first dev load after a bame rebuild is slow (dependency optimisation).
- Known flaky `src/app/pregame-draft.test.ts` (Midgatan) did not fail in any of the full runs during 1B.
