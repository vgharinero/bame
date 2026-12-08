# Track 1 — devtools usability pass (before 1H3)

Agreed with the owner on 2026-12-08. Read [track-1-status.md](./track-1-status.md) first. Scope: `@bame/devtools` (element, store), `@bame/sandbox` (field choices) and Midgatan `src/devtools/`, `src/game/engine/sandbox/`. Labels stay English or message keys; translating the panel is 1H3, so put every new user-visible string where 1H3 can catalog it (no strings built by concatenation).

## Why

The owner used the panel and found:

1. **Table:** changing View or Control sometimes breaks the game flow (e.g. a round where several seats must answer). In Midgatan, View is the seat you see *and act as*, and Control means both "acts while paused" (bame) and "no bot plays it" (Midgatan). Viewing a bot seat you don't control lets you and the bot both act for it; controlling a bot seat that must act while viewing another one stalls the game. The JSON inspector is a raw dump of a huge state.
2. **Actions** need internal names typed by hand: phase, resource, card and award are free-text fields, and field labels are raw schema keys.
3. **Tools of modules the match doesn't use** are listed (Seafarers actions as unavailable, the Seafarers scenario, which silently turns a base match into a Seafarers match).
4. **Network:** presence has no effect in a local match (only online sessions show presence).
5. **Scenarios** mixes match scenarios (replace the real match) with the UI Lab (fake visuals); announcement variants hide in a dropdown, so they look like they have no button.

## Target structure

Organised by what a developer does: get to a state, decide who plays, look at the state, go back and reproduce, see visuals without reaching them, change rules or network.

```
┌ bame devtools ─────────────────────────── local · turn 12 · main · ▶ Ana ┐
│  [⏸ Pause bots] [Step 1]                                    [_] [×]     │  header: always visible
├─────────────────────────────────────────────────────────────────────────┤
│ Players │ Edit │ Rules │ States │ History │ Inspect │ UI Lab │ (Network)│  tabs, by frequency
├─────────────────────────────────────────────────────────────────────────┤
│ SECTION TITLE                                          (muted hint)     │
│   label            [control]                                            │
│   label            [control]                       [Primary action]     │
│ ─────────────────────────────────────────────────────────────────────── │
│ SECTION TITLE                                                  ▸        │  collapsible groups
├─────────────────────────────────────────────────────────────────────────┤
│ ✓ Resources set for Ana                                                 │  one feedback line
└─────────────────────────────────────────────────────────────────────────┘
```

**Tabs:** the 7 above (8 with Network on online matches) if they fit the panel at its minimum width without scrolling or wrapping. If not, merge Rules into Edit (as its first section) and Inspect into History (the inspector follows the selected step).

Outside the panel, unchanged: the pill (with pause and step badges), the scrub bar (previous/next, play, back to live, fork), the pick pill.

## Tab by tab

Verdicts: **Keep**, **Fix** (bug or missing data), **Rethink** (new design), **Move**, **Cut**.

### Players (was Table)
| Item | Verdict | Control | Notes |
|---|---|---|---|
| Seat list | Rethink | table: avatar, name, **Played by** (segmented Bot / You), turn status | Replaces View + Control. You view the seat you play. Several seats may be "You" (hot seat); a 👁 per row picks which of them you view. Taking over a seat that is being waited on switches the view to it, so the game never stalls. |
| View another seat | Rethink | 👁 on a seat you don't play | Read-only spectator view (the read-only presentation from 1H2): you can never race a bot. |
| Give turn | Keep | row button | `sandbox:takeTurn`. |
| Pause / Step | Move | header | Used from every tab. |
| JSON inspector | Move | Inspect tab | |

Midgatan: "Played by: Bot" on a human seat needs a bot profile (use the default profile). The seat's bot flag in the roster doesn't change; the sandbox's `controlled` list stays the source of truth.

### Edit (was Actions)
| Item | Verdict | Control | Notes |
|---|---|---|---|
| Player picker | New | one select at the top, default the current player | Shared by every edit that targets a player. |
| Quick start | Keep | primary button | Only shown during setup. |
| Roll dice | Fix | two die pickers (1–6) + Roll | Labelled fields. |
| Set phase | Fix | dropdown of the match's phases | |
| Set resources | Fix + merge | a stepper per resource, plus "all" | Merge `midgatan:resource` and `midgatan:resources` into one action (optional resource = all). |
| Give card / Clear cards | Fix | card dropdown + Give; Clear | |
| Award holder | Fix | award dropdown + holder (player / nobody / automatic) | |
| Erase piece | Keep | board pick, continuous | |
| Module edits | Fix | own section, only when the module is in the match | |
| Built-in `sandbox:*` actions | Cut from the list | | They have dedicated controls (Players, header, Rules). |
| Filter box | Cut | | Not needed once grouped and named. |

**bame:** sandbox fields gain match-dependent choices, e.g. `choices: (view) => readonly { value: string; label: Text }[]`, validated like a choice field and rendered as a select. Every field has a `label` (no raw schema keys). This is also the field data layer creative mode reuses.

### Rules
| Item | Verdict | Control | Notes |
|---|---|---|---|
| Sandbox toggles (unlimited resources, free build, out of turn, never end) | Keep | switches with a one-line hint each | |
| Game settings (Midgatan `LiveSettings` slot) | Fix | form + Apply | Resource-reserve fields render empty with a disabled Apply. |

### States (was Scenarios, plus import/export)
| Item | Verdict | Control | Notes |
|---|---|---|---|
| Match scenarios | Fix | list: name, one-line description, Load | Only scenarios whose modules match the current match. Load says it replaces the match. |
| Export / Import | Move | from Timeline | Everything that saves or loads a whole match lives here. |

### History (was Timeline)
| Item | Verdict | Control | Notes |
|---|---|---|---|
| Step list | Keep | step #, player, move, ⚠ when broken | Clicking scrubs. |
| Fork here | Keep | button on the selected step | |
| What changed in this step | New | diff list (`diffState`) | |
| Replay check | Keep | secondary button | |
| Play / speed | Cut | | The scrub bar has play. |

### Inspect (new)
State tree of whatever the arena shows (live, scrubbed step or preview): expand/collapse, search by key or value, copy value or path, highlight what changed since the previous step. Built on native `<details>` in the element (no dependency unless clearly justified).

### UI Lab (Midgatan slot, own tab)
| Item | Verdict | Control | Notes |
|---|---|---|---|
| Tabletop states (HUD scenarios + history alerts) | Rethink | one-click list + Back to live | |
| Announcements | Rethink | one button per announcement, player select, keep open | |
| Steal | Keep | perspective, loot, Play | Owns the victim-picker step (removed from Dialogs). |
| Dice animation | Keep | die pickers + Play; tuning controls (seek, animation time, hold result) in a collapsed "Tuning" group | Owner keeps tuning controls for future tweaks. "Apply to match" is cut (Edit's Roll does it). |
| Dialogs | Keep | buttons grouped: modals / popups / overlays | |
| Card gallery | Keep | button that opens it | |
| Test production, Test ticker | Cut | | A real roll or move does both; remove their `present.ts` branches. |
| Opening roll in Dice | Cut | | It is in Announcements. |
| "Open live dialog" in Cards | Cut | | It is in Dialogs. |

bame: a second slot (e.g. `slot="lab"`) and a tab that appears when the host provides it.

### Network
Only for online matches (the host passes `network` only there). Latency, fail next, offline, presence per seat. Verify it works online.

## General UI rules
- Hierarchy: header (match status, global actions) → tabs (jobs) → sections (small-caps title, optional muted hint) → label + control rows → one primary button per section.
- Never silently disabled: show the reason the sandbox returns, as muted text or a tooltip.
- One feedback line at the bottom of the panel for results and errors; readable messages, not raw codes (1H3 translates them).
- Collapsible groups remember their state; long tabs open with only the main group expanded.
- The UI Lab and Rules slots use the panel's plain elements, so they look like the rest.

## Order and verification
1. Show the owner a mockup (ASCII or a screenshot) of **Players** and **Edit** before building them; both are new designs.
2. bame first (field choices, slot, tabs, inspector), rebuild, then Midgatan.
3. Update `pnpm test:devtools` for the new structure; add element tests for Played by (no stall, no race) and for hidden module tools.
4. All checks in both repos, `pnpm test:devtools`, the production bundle still contains no devtools.
5. Update the status doc (decisions, gaps: remove the ones fixed) and BACKLOG.md; delete this file when done (git history keeps it).
