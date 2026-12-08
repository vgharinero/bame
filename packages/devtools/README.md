# @bame/devtools

**Dev-only devtools for Bame games: a framework-free `<bame-devtools>` panel, its state store, and network simulation.** Install it as a dev dependency; it is never meant to ship to players.

```bash
pnpm add -D @bame/devtools @bame/core
```

Rule of thumb: *if it must be in the match history, it belongs in `@bame/sandbox`; if it should vanish when the tab closes, it belongs here; if it is a fact about any match, it belongs in `@bame/core/replay`.* A forced dice roll is a sandbox edit. A simulated disconnect is devtools.

## `createDevtoolsStore`

```ts
import { createDevtoolsStore } from '@bame/devtools';

const ui = createDevtoolsStore({ storage: localStorage }); // persists corner, tab and playback speed
ui.open();
ui.pick('risk:set-armies');                 // panelMode 'picking', activeTool set
ui.scrub(12, timeline.length);              // panelMode 'scrubbing'; returnToLive() to stop
ui.setBusy('arena-animation', true);        // multi-source: sources never clobber each other
ui.setOverride('presence.p2', 'offline');

const off = ui.subscribe((snapshot) => render(snapshot));
```

The store mirrors other bame stores structurally (`getSnapshot` + `subscribe`), so React's `useSyncExternalStore` works directly. Snapshots are frozen and replaced only on change. The package has no DOM access except the optional injected `storage`.

`snapshot.busy` is `picking || scrubbing || any busy source`. Feed it to the bot controller in `@bame/vanilla` so bots wait while you pick or scrub:

```ts
const bots = createBotTurnController({ ...options, enabled: !ui.getSnapshot().busy });
ui.subscribe((snapshot) => bots.update({ ...options, enabled: !snapshot.busy }));
```

(`@bame/devtools` deliberately does not depend on `@bame/vanilla`.)

## `withNetworkSimulation`

```ts
import { withNetworkSimulation, NETWORK_OVERRIDES } from '@bame/devtools';

const runtime = withNetworkSimulation(createBameClient({ url }), ui);
ui.setOverride('network.latencyMs', 800);   // delay every call and subscription update
ui.setOverride('network.failNext', 2);      // the next 2 mutating calls fail (decremented)
ui.setOverride('network.offline', true);    // reject everything, drop updates
ui.setOverride('presence.p2', 'away');      // fake presence in presence.get/subscribe
```

Simulated failures reject with `BameTransportError` codes `NETWORK_SIMULATED_FAILURE` / `NETWORK_OFFLINE`. Reads (`get*`, `list*`, `preview*`) never consume `failNext`. Nothing is recorded in the match.

## `<bame-devtools>` (`@bame/devtools/element`)

A custom element (Shadow DOM, [lit-html](https://lit.dev/docs/libraries/standalone-templates/)) that renders a draggable pill and a panel. It talks to your game only through a **host** and the store, so it works with any framework or none:

```ts
import { runtimeHistory } from '@bame/devtools';
import { mountDevtools, type DevtoolsHost } from '@bame/devtools/element';

// `sandbox.edit` may return a bame move result as is ({ ok, code, error }).
const host: DevtoolsHost = {
  label: 'local',
  view: { get: () => view, subscribe: onViewChange, playerId: () => me, setPlayerId: switchSeat },
  sandbox: { game: sandboxGame, edit: (id, payload) => sandboxEdit(id, payload) }, // Players' "Played by", Edit, Rules
  history: runtimeHistory(sandboxGame, runtime.matches, matchId),                   // History, Inspect; runtime from createBame({ allowMatchLoad: true })
  network: true,                                  // Network: only for online matches (the runtime is wrapped with withNetworkSimulation)
  scenarios: (players) => myScenarios(players),   // States: defineScenario(...) results for these seats (their `description` is shown)
  translate: (text, params) => lookup(text, params), // player text; return undefined when missing
  locale: 'es',                                   // panel language (default 'en', also the fallback)
  messages: { es: { devtools: panelEs } },        // add or override languages (see below)
};
const devtools = mountDevtools({ store: ui, host });
devtools.setHost(nextHost); // new match, same panel state
devtools.destroy();
```

Tabs appear only for the capabilities the host provides (or the slots you fill):

- **Players**: seats with *Played by* (You / Bot, the sandbox `controlled` list), the viewed seat (👁) and *Give turn*. Viewing a seat a bot plays is read-only for the game to render (spectator).
- **Edit**: every `listSandboxActions` entry as a form, grouped by the action's `group` in collapsible sections, with a player picker for `subject` fields. Fields use their `choices` (selects) and `initial` values; counts get steppers and *Fill*; board-target fields start a pick. Built-in `sandbox:*` actions are not listed (they live in the header and Players).
- **Rules**: plugin options with their hints, plus `slot="rules"`.
- **States**: scenarios (name, description, Load) and export/import.
- **History**: steps, scrub/playback, fork, replay check and what changed.
- **Inspect**: the view as a searchable tree; copy path or value; changed values are highlighted.
- **UI Lab**: `slot="lab"` (game preview tools).
- **Network**: latency, failures, offline, presence.

Pause and Step sit in the panel header; the result of the last action (or its readable error) is one feedback line at the bottom. Light-DOM children with `slot="rules"` or `slot="lab"` render inside those tabs and get the panel's look: plain `button` (`primary`, `ghost`, `active`), `input`, `select`, `textarea`, `fieldset`/`legend`, `details`/`summary`, `h3`, `p` and the helper classes `row`, `grid`, `group`, `button-list`, `hint`, `field`/`label`, `check`, `muted`, `mono`, `notice` and `error` are styled for you, so game tools need little or no CSS of their own. `Shift+D` toggles the panel; `Esc` cancels a pick or scrub.

### Text and languages

The panel's own text is the `devtools` catalog (`devtoolsMessages`, English; keys typed as `DevtoolsMessageKey`). `@bame/sandbox` ships the English of its built-in actions and error codes (`sandboxMessages`: `sandbox` and `errors` namespaces). Hosts pass `locale` and add or override any of them through `messages` (`{ [locale]: { [namespace]: { key: 'text with {param}' } } }`); a missing key falls back to English per key. `useDevtools` re-renders the panel when `locale` or `messages` change, so it can follow the app language.

Player-facing text (`Text`: sandbox labels, choices, groups, scenarios) and error codes (`{ ns: 'errors', key: CODE, params }`) go through one chain: the host's `translate(text, params?)`, then the bundled catalogs, then the key (error codes: humanized, `INVALID_AMOUNT` → `Invalid amount`). `translate` returns `undefined` when it has no translation, so nothing compares strings; `{ playerId }` parameters arrive as seat names. Errors with `params.field` name the field by its label.

While scrubbing, the store's `timeline.preview` holds the projected view of the scrubbed step for the viewer; render it instead of the live view. While picking, call `resolvePick({ game, view, activeTool, edit, endPick })` to learn which board target to make clickable.

## React (`@bame/devtools/react`)

`useDevtools` does the wiring above for a React match (React is an optional peer dependency). Capabilities (`sandbox`, `history`, `scenarios`, `translate`, `locale`, `messages`) have the same shapes as in `DevtoolsHost`:

```tsx
import { useDevtools } from '@bame/devtools/react';

const dev = useDevtools(import.meta.env.DEV && {
  store: ui,
  load: () => import('@bame/devtools/element'),     // lazy: production bundles never load it
  view, viewer: [userId, setUserId], seats,
  sandbox: { game: sandboxGame, edit: moves.sandboxEdit },
  history: matchId ? runtimeHistory(sandboxGame, runtime.matches, matchId) : undefined,
  network: true,
  slots: { lab: <MyPreviews /> },           // also `rules`
});
const shown = dev.preview ?? view;                   // scrubbed step, or live
const botsEnabled = !dev.busy;                       // picking, scrubbing or any busy source
// dev.revision bumps on fork/import/scenario: remount the board so its animations restart
return <>
  <Board key={dev.revision} view={shown} pick={dev.pick} onAnimating={dev.setArenaBusy} />
  {dev.mount}
</>;
```

## License

MIT
