# @bame/sandbox

**Game-agnostic sandbox wrapper for Bame games: typed editor actions, pause/step, seat control and plugin composition, built on `extendGame` from `@bame/core`.**

Use it for dev tooling, a player-facing creative mode, analysis boards or online playtesting. The wrapper **changes no rules by default**: wrapping a normal match does not make it play differently. Relaxations are runtime plugin options, off by default.

```bash
pnpm add @bame/sandbox @bame/core
```

## Example (Risk-like game)

```ts
// risk/sandbox.ts
import { choiceField, numberField, targetField } from '@bame/core/patterns';
import {
	composeSandboxPlugins,
	createSandboxGame,
	defineSandboxAction,
	defineSandboxPlugin,
	type SandboxContext,
} from '@bame/sandbox';

const setArmies = defineSandboxAction({
	id: 'risk:set-armies',
	label: 'Set armies',
	behavior: 'pick-on-board',
	fields: {
		territory: { ...targetField('territory'), label: 'Territory' },
		armies: { ...numberField({ min: 1, max: 99 }), default: 10, label: 'Armies' },
	},
	execute(ctx: SandboxContext<RiskState>, { territory, armies }) {
		ctx.state.territories[territory].armies = armies;
	},
});

export const riskSandbox = defineSandboxPlugin<RiskState>({
	id: 'risk',
	setup(ctx, state) { /* skip territory draft */ },
	actions: [
		setArmies,
		defineSandboxAction({
			id: 'risk:set-phase',
			label: 'Jump to phase',
			reset: 'phase',
			fields: { phase: { ...choiceField({ options: ['reinforce', 'attack', 'fortify'] }), label: 'Phase' } },
			execute(ctx: SandboxContext<RiskState>, { phase }) { ctx.state.phase = phase; },
		}),
	],
	beforeEdit(ctx, action) { if (action.reset) ctx.state.pendingAttack = null; },
	afterEdit(ctx) { ctx.state.continentBonus = computeBonuses(ctx.state); },
});
const capitals = defineSandboxPlugin<RiskState, RiskConfig>({
	id: 'capitals',
	when: ({ config }) => !!config.capitals,
	actions: [setCapital],
});

export const riskSandboxGame = createSandboxGame(risk, composeSandboxPlugins(riskSandbox, capitals));

await moves.sandboxEdit('risk:set-armies', { territory: 'alaska', armies: 40 });
await moves.sandboxEdit('sandbox:pause', { paused: true });
await moves.sandboxEdit('sandbox:step', {});
```

**Typing.** `defineSandboxPlugin<TState, TConfig, TView, TOptions>` takes the *base* game's types (hooks receive them with the `sandbox` slice added), and `composeSandboxPlugins` keeps them. `createSandboxGame` checks at compile time that the plugin was written for the wrapped game: a plugin for another state, config or view fails with a readable error on the `plugin` argument. Untyped plugins (`defineSandboxPlugin({ ... })`) stay compatible with any game. The returned game is fully typed: state, view, the sandbox slice with the plugin options, and `moves.sandboxEdit(id, payload)`.

The sandbox game is named `${game.name}-sandbox` (override with `createSandboxGame(game, plugin, { name })`), so its matches never mix with regular ones.

## Concepts

### One move: `sandboxEdit(id, payload)`

Every edit goes through a single transport move. It is a **free move** (`turn.freeMoves`): allowed out of turn, never counts toward `movesPerTurn`, and never ends the turn unless the action returns `ctx.endTurn()`. Edits are recorded in the match history, so `replayMatch`, timelines, snapshots and scenarios reproduce them.

Validation runs in `validateArgs`/`checkMove` (clients) **and** again in the move (server-authoritative): editor rights → action lookup (only enabled plugins) → strict payload validation → `available(view)` → `canPerform(view, payload)`. Then: undo policy → every enabled plugin's `beforeEdit` → `execute` (an `invalid(...)` aborts with no state change) → `afterEdit` → `keepTurn()` unless the action returned a directive.

`available` and `canPerform` receive the caller's **sandbox view** (base view + plugin `view` hooks + the `sandbox` slice) as a `SandboxActionView`: `playerId`, `players`, `state`, `turn` and `status`, without storage metadata, so the same check runs inside the move.

### Payload fields

`fields` uses the core field builders (`numberField`, `choiceField`, `booleanField`, `textField`, `listField`, `targetField`), extended with a `label` (required: UIs never show the field key) and optionally `default` or `optional: true`, so validation and UI metadata come from one definition and payload types are inferred. Any Standard Schema (Valibot, Zod, ...) is accepted instead of a field map. Fields declared with `targetField('player')` are checked against the match's seats; by convention, actions that target a player take an optional `playerId` field and default to the caller.

Sandbox fields can also take match-dependent UI data, resolved from the caller's view:

- `choices(view)`: the allowed values with labels (`{ value, label }[]`), e.g. the match's cards. Payloads outside them fail with `SANDBOX_INVALID_PAYLOAD` (`params.field`). For a record field the choices are its keys (a `counts` field: one stepper per key).
- `initial(view, { subject })`: the value a form starts with, e.g. the current phase or a seat's hand.
- `subject: true`: marks the player field the action is about; UIs show one player picker and pass it as `subject` to `initial`.

Actions take UI hints too: `group` (a section title), `submit` (the button label) and `visible(view)`. A hidden action (`visible` returns false, e.g. a module that is off) is not listed and fails as `SANDBOX_UNAVAILABLE`; use `available` for actions that are shown but cannot run right now.

### State: `state.sandbox`

```ts
interface SandboxCoreState {
	paused: boolean;            // default false
	controlled: string[];       // default [first player]
	editors: string[] | 'all';  // default 'all'
	stepBudget: number;         // default 0
	plugins: string[];          // enabled plugin ids, fixed at setup
	options: Record<string, unknown>; // enabled plugins' option values (e.g. state.sandbox.options.freeBuild)
}
```

- **Pause**: while `paused`, any non-edit move by a seat not in `controlled` is denied (`SANDBOX_PAUSED`), unless `stepBudget > 0`, which the move consumes. `controlled` is a list so hot-seat and online play (several humans) work.
- **Editors**: only `editors` may call `sandboxEdit` (`SANDBOX_FORBIDDEN`), e.g. host-only online.
- Initial values: `createSandboxGame(game, plugin, { defaults: { paused: true } })` or a plugin `setup`.

### Built-in actions

| id | payload | effect |
|---|---|---|
| `sandbox:pause` | `{ paused }` | toggle pause |
| `sandbox:control` | `{ playerIds }` | set `controlled` (may be empty: every seat played by bots) |
| `sandbox:takeTurn` | `{ playerId, exclusive?, control? }` | end the current turn handing it to `playerId`; adds them to `controlled` (`control: false` leaves `controlled` as is; `exclusive: true` makes them the only controlled seat) |
| `sandbox:step` | `{}` | `stepBudget = 1`: the next move by a paused seat goes through |
| `sandbox:option` | `{ key, value }` | set a plugin option (validated by its field) |
| `sandbox:configure` | `patch` | delegates to the plugin's `configure` (often via `applyLiveSettings`); `SANDBOX_UNAVAILABLE` if none |

Error codes: `SANDBOX_PAUSED`, `SANDBOX_FORBIDDEN`, `SANDBOX_UNKNOWN_ACTION`, `SANDBOX_INVALID_PAYLOAD`, `SANDBOX_UNAVAILABLE` (exported as `SANDBOX_ERROR_CODES`).

### Plugins

```ts
defineSandboxPlugin({
	id,                // unique; stored in state.sandbox.plugins when enabled
	when,              // ({ config, players }) => boolean, evaluated once in setup
	options,           // defineSettings(...) runtime toggles, stored on state.sandbox.options (keys unique across plugins)
	setup,             // quick start; may turn options on
	actions,           // defineSandboxAction(...)[]
	beforeEdit, afterEdit, afterMove,
	moves,             // (base) => overrides, active only while the plugin is enabled
	checkMove,         // middleware for non-edit moves (e.g. free placement)
	view,              // { before(state), after(view, ctx) }
	endIf,             // 'normal' | 'never' | (ctx, next) => result
	configure,         // implementation of sandbox:configure (at most one plugin)
	allowOutOfTurn,    // (sandbox, move) => boolean: runtime out-of-turn relaxation (becomes the game's turn.allowOutOfTurn policy)
});
```

- **Gating**: `when` sees `config`, which views and `checkMove` never do, so it runs once in setup and the result is stored in `state.sandbox.plugins`. Every later consumer (`checkMove`, moves, view hooks, `listSandboxActions`, replay) reads that list. Use `available(view)` for anything that can change mid-match.
- **Composition**: `composeSandboxPlugins(base, seafarers, ...)` throws on duplicate plugin ids, action ids or option keys (including collisions with built-in keys). Hooks of enabled plugins run in argument order, so pass expansion plugins in module dependency order. Module selection itself stays in `configureModules`; a game's module manifest contributes a plugin per module with a `when` that checks the module is enabled.
- **Undo**: `undo: 'checkpoint'` captures a checkpoint-undo snapshot (`@bame/core/patterns`) before the edit; any other edit clears it. This only happens when the state already has the checkpoint key (`createSandboxGame(..., { checkpoint: { key, omitKeys } })`), so games without checkpoint undo are untouched.
- **Turn relaxations**: when any plugin defines `allowOutOfTurn`, the wrapper enforces the base game's out-of-turn rules itself and lets the hook relax them while its option is on.

### UI data

`listSandboxActions(game, view, { subject? })` and `listSandboxOptions(game, view)` return plain, JSON-serializable descriptors (id, label, group, submit, behavior, field metadata with resolved `choices` / `initial`, availability / current value) for any UI. Labels are `Text` (`string | MessageReference`). Built-in `sandbox:*` actions use references into `sandboxMessages` (English, `sandbox` namespace; sandbox error codes under `errors`); hosts merge it into their catalogs and add other languages under the same keys. `isSandboxState(state)` detects a sandbox slice.

## License

MIT
