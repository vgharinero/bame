# @bame/devtools

**Framework-free devtools state and dev-only network simulation for Bame games.** Install it as a dev dependency; it is never meant to ship to players.

```bash
pnpm add -D @bame/devtools @bame/core
```

Rule of thumb: *if it must be in the match history, it belongs in `@bame/sandbox`; if it should vanish when the tab closes, it belongs here; if it is a fact about any match, it belongs in `@bame/core/replay`.* A forced dice roll is a sandbox edit. A simulated disconnect is devtools.

## `createDevtoolsStore`

```ts
import { createDevtoolsStore } from '@bame/devtools';

const ui = createDevtoolsStore({ storage: localStorage }); // storage only persists the panel corner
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

## License

MIT
