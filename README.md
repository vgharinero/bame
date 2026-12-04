# Bame

**A lightweight, zero-dependency, type-safe game engine for singleplayer, local multiplayer, and online multiplayer turn-based games.**

Define your game's state, moves, secret views, and win conditions using pure TypeScript functions—and get turn rotation, deterministic seeded randomness, optimistic-concurrency lobbies/matches, player profiles & leaderboards, and authoritative server transport out of the box.

---

## Why Bame?

- **Pure, Readable Game Logic:** Write `setup`, `moves`, `view`, and `endIf` as regular top-level TypeScript functions and pass them to `defineGame({ ... })`.
- **Zero Dependencies in `@bame/core`:** Works anywhere standard Web APIs exist—Browsers, Node.js, Next.js App Router, Cloudflare Workers, Bun, and Deno.
- **Pay Only for What You Use:** Install only `@bame/core` and bring your own UI/storage, or pick from official **client/runtime adapters** (`@bame/console`, `@bame/react`, `@bame/vue`, `@bame/vanilla`, `@bame/board`, `@bame/bot`, `@bame/sandbox`, `@bame/devtools`), **Storage adapters** (`@bame/storage-local`, `@bame/storage-sqlite`, `@bame/storage-redis`, `@bame/storage-supabase`, `@bame/storage-firestore`), and **Server adapters** (`@bame/server-node`, `@bame/server-vite`, `@bame/server-fastify`, `@bame/server-ws`).
- **True Hidden Information & Anti-Cheat:** Run an authoritative server in one line with `createBameHandler(bame)` or `listenBameServer(bame)` so secret cards, hidden moves, and the RNG seed never leave the server.
- **All 6 Combinations Supported Out of the Box:**
  - **Singleplayer** (`players: 1`)
  - **Local Multiplayer** (Pass-and-Play / Hotseat on one device)
  - **Online Server Multiplayer** (Multi-terminal or multi-browser-tab with public/private lobbies & 6-letter join codes)

---

## Quickstart

### Option A: Scaffold a New Game with the CLI

```bash
# Create an interactive terminal game
npx @bame/cli init my-terminal-game --template console

# Or create a Vite + React game
npx @bame/cli init my-web-game --template react
```

### Option B: Install Packages Directly

```bash
# Core engine only (0 dependencies)
pnpm add @bame/core

# Optional client / adapter packages
pnpm add @bame/console    # Interactive terminal runner
pnpm add @bame/vanilla    # Framework-agnostic reactive client stores
pnpm add @bame/react      # Headless React Provider, hooks & control-flow primitives
pnpm add @bame/vue        # Headless Vue 3 composables
pnpm add @bame/board      # Optional pan, zoom, and fit-to-bounds board viewport primitives
pnpm add @bame/bot        # Optional bot personalities, utility AI, and MCTS/Expectimax search
pnpm add @bame/sandbox    # Optional sandbox / editor mode for any game (extendGame-based)
pnpm add -D @bame/devtools # Dev-only devtools panel, state and network simulation

# Optional Storage & Realtime adapters
pnpm add @bame/storage-local      # Local JSON file persistence
pnpm add @bame/storage-sqlite     # SQLite ACID persistence (native node:sqlite)
pnpm add @bame/storage-redis      # Redis/Valkey Lua CAS storage & pub/sub realtime
pnpm add @bame/storage-supabase   # Supabase Postgres + Realtime adapter
pnpm add @bame/storage-firestore  # Firebase Firestore transactional adapter

# Optional Server / Host adapters (for non-Fetch hosts or WebSockets)
pnpm add @bame/server-node        # Node HTTP/Connect bridge + standalone server
pnpm add @bame/server-vite        # Vite dev & preview plugin for /api/bame
pnpm add @bame/server-fastify     # Fastify plugin + route handler bridge
pnpm add @bame/server-ws          # Multiplexed WebSocket server + fetch bridge
```

---

## Define a Game in ~25 Lines

```ts
import { defineGame, invalid, type EndIfContext, type MoveContext, type SetupContext } from '@bame/core';

export interface NimState {
	sticks: number;
}

export interface NimConfig {
	sticks?: number;
}

function setup({ config }: SetupContext<NimConfig>): NimState {
	return { sticks: config?.sticks ?? 15 };
}

function take({ state }: MoveContext<NimState>, count: number) {
	if (![1, 2, 3].includes(count) || count > state.sticks) {
		return invalid('Take 1, 2, or 3 sticks (up to remaining sticks)');
	}
	state.sticks -= count;
}

function endIf({ state, player }: EndIfContext<NimState>) {
	if (state.sticks === 0) {
		return { winner: player.id };
	}
	return undefined;
}

export const nim = defineGame({
	name: 'nim',
	players: 2,
	setup,
	moves: { take },
	endIf,
});
```

---

## Monorepo Architecture & Packages

```text
packages/
  core/                   -> @bame/core               (Engine, Lobbies, Matches, Profiles, HTTP+SSE Server/Client, Testing)
  cli/                    -> @bame/cli                (bame init <name> --template console | react)
  board/                  -> @bame/board              (Pan/zoom camera, controller, gestures & MapViewport)
  bot/                    -> @bame/bot                (Personalities, utility AI, step runner & lookahead search)
  sandbox/                -> @bame/sandbox            (Sandbox wrapper: editor actions, pause/step, seats, plugins)
  devtools/               -> @bame/devtools           (Dev-only devtools panel, store & network simulation)
  clients/
    vanilla/              -> @bame/vanilla            (Framework-agnostic reactive match/lobby/profile stores)
    react/                -> @bame/react              (Headless BameProvider & React hooks)
    vue/                  -> @bame/vue                (Headless Vue 3 Composition API composables)
    console/              -> @bame/console            (runConsoleGame for local & online terminal play)
  storage/
    local/                -> @bame/storage-local      (localFileStorage)
    sqlite/               -> @bame/storage-sqlite     (sqliteStorage via node:sqlite)
    redis/                -> @bame/storage-redis      (redisStorage + redisRealtime)
    supabase/             -> @bame/storage-supabase   (supabaseStorage, supabaseRealtime, createSupabaseUserResolver)
    firestore/            -> @bame/storage-firestore  (firestoreStorage)
  server/
    node/                 -> @bame/server-node        (createBameNodeHandler + listenBameServer)
    vite/                 -> @bame/server-vite        (bameVitePlugin for Vite dev & preview)
    fastify/              -> @bame/server-fastify     (bameFastifyPlugin + createBameFastifyHandler)
    ws/                   -> @bame/server-ws          (attachBameWebSocketServer + createBameWebSocketFetch)
```

| Package | Description | Docs |
| :--- | :--- | :--- |
| [`@bame/core`](./packages/core) | Zero-dependency game engine (`defineGame`, `createBame`, `createBameHandler`, `createBameClient`, `simulate`) | [README](./packages/core/README.md) |
| [`@bame/cli`](./packages/cli) | Project scaffolder (`bame init <name> --template console \| react`) | [README](./packages/cli/README.md) |
| [`@bame/board`](./packages/board) | Optional pan, zoom, and fit-to-bounds viewport math, gestures, and `<MapViewport>` | [README](./packages/board/README.md) |
| [`@bame/bot`](./packages/bot) | Bot toolkit (`resolveBotContext`, `botActions`, `runBotStep`, `createCoreModel`, `flatMonteCarlo`, `expectimax`, `mcts`) | [README](./packages/bot/README.md) |
| [`@bame/sandbox`](./packages/sandbox) | Game-agnostic sandbox (`createSandboxGame`, `defineSandboxPlugin`, `defineSandboxAction`, `composeSandboxPlugins`, `listSandboxActions`) | [README](./packages/sandbox/README.md) |
| [`@bame/devtools`](./packages/devtools) | Dev-only `<bame-devtools>` panel (`/element`, `/react`), its store (`createDevtoolsStore`) and network simulation (`withNetworkSimulation`) | [README](./packages/devtools/README.md) |
| [`@bame/vanilla`](./packages/clients/vanilla) | Framework-agnostic reactive client stores (`createMatchStore`, `createLocalMatchStore`, `createLobbyStore`, `createLobbySessionStore`) | [README](./packages/clients/vanilla/README.md) |
| [`@bame/react`](./packages/clients/react) | Headless React hooks (`BameProvider`, `useLocalMatch`, `useMatch`, `useLobby`, `useLobbySession`, `useProfiles`) | [README](./packages/clients/react/README.md) |
| [`@bame/vue`](./packages/clients/vue) | Headless Vue 3 composables (`provideBame`, `useMatch`, `useLocalMatch`, `useLobby`, `useLobbySession`, `useProfile`) | [README](./packages/clients/vue/README.md) |
| [`@bame/console`](./packages/clients/console) | Terminal runner (`runConsoleGame` with `mode: 'local' \| 'online'`) | [README](./packages/clients/console/README.md) |
| [`@bame/storage-local`](./packages/storage/local) | Local JSON file storage (`localFileStorage` with optional `reuseInProcess`) | [README](./packages/storage/local/README.md) |
| [`@bame/storage-sqlite`](./packages/storage/sqlite) | SQLite ACID transactional storage (`sqliteStorage` on `node:sqlite`) | [README](./packages/storage/sqlite/README.md) |
| [`@bame/storage-redis`](./packages/storage/redis) | Redis/Valkey Lua CAS storage & pub/sub realtime (`redisStorage`, `redisRealtime`) | [README](./packages/storage/redis/README.md) |
| [`@bame/storage-supabase`](./packages/storage/supabase) | Supabase Postgres + Realtime adapter + bearer auth resolver | [README](./packages/storage/supabase/README.md) |
| [`@bame/storage-firestore`](./packages/storage/firestore) | Firebase Firestore transactional storage adapter | [README](./packages/storage/firestore/README.md) |
| [`@bame/server-node`](./packages/server/node) | Node.js `http` / Connect bridge (`createBameNodeHandler`) & standalone server (`listenBameServer`) | [README](./packages/server/node/README.md) |
| [`@bame/server-vite`](./packages/server/vite) | Vite dev & preview middleware plugin (`bameVitePlugin`) | [README](./packages/server/vite/README.md) |
| [`@bame/server-fastify`](./packages/server/fastify) | Fastify plugin & hijacked SSE route bridge (`bameFastifyPlugin`) | [README](./packages/server/fastify/README.md) |
| [`@bame/server-ws`](./packages/server/ws) | Multiplexed WebSocket server & `fetch` transport (`attachBameWebSocketServer`, `createBameWebSocketFetch`) | [README](./packages/server/ws/README.md) |

---

## Playable Example Games (`examples/`)

Every example in [`examples/`](./examples) is a **real, playable game** demonstrating one combination of **Play Mode × UI Adapter**:

| Play Mode | Console (`@bame/console`) | React (`@bame/react`) |
| :--- | :--- | :--- |
| **1. Singleplayer** | [**Guess the Number**](./examples/guess-number)<br>`pnpm example:guess-number` | [**Lights Out (3×3)**](./examples/lights-out)<br>`pnpm example:lights-out` |
| **2. Local Multiplayer (Hotseat)** | [**Nim (15 Sticks)**](./examples/nim)<br>`pnpm example:nim` | [**Tic-Tac-Toe**](./examples/tic-tac-toe)<br>`pnpm example:tic-tac-toe` |
| **3. Online Authoritative Server** | [**High Card Showdown**](./examples/high-card)<br>Server: `pnpm example:high-card:server`<br>Clients: `pnpm example:high-card:play` | [**Rock Paper Scissors**](./examples/rock-paper-scissors)<br>`pnpm example:rps` *(open in 2 browser tabs)* |

---

## Running, Testing & Contributing

### Prerequisites
- **Node.js** $\ge 20$ (tested on Node v24)
- **pnpm** $\ge 9$

### Setup & Build
```bash
# 1. Install dependencies across all workspace packages and examples
pnpm install

# 2. Build all @bame/* packages
pnpm build
```

### Run Unit & Integration Tests
All game engine rules, deterministic RNG/clocks, storage adapters, authoritative server/client RPC + SSE streams, and all 6 example game definitions are tested via **Vitest**:

```bash
# Run the full test suite once
pnpm test

# Run tests in interactive watch mode
pnpm test:watch
```

### Typecheck & Lint
```bash
# Typecheck all packages and examples
pnpm typecheck

# Run Biome formatter & linter check
pnpm check

# Auto-fix formatting and lint issues
pnpm check:fix
```

---

## Building Games with AI Agents (`AGENTS.md`)

Bame includes a comprehensive AI Agent guide in **[`packages/cli/AGENTS.md`](./packages/cli/AGENTS.md)** (also generated automatically in your project root when you run `npx @bame/cli init`).
- **In AI IDEs (Gemini / Antigravity, Cursor, Windsurf, Copilot, Claude Code):** The agent reads `AGENTS.md` automatically.
- **In Web Chat (Gemini, ChatGPT, Claude):** Upload [`packages/cli/AGENTS.md`](./packages/cli/AGENTS.md) and ask: *"Using this Bame guide, build me a playable ----- game in React."*

---

## License

[MIT](./LICENSE) © [Víctor Granados (@vgharinero)](https://github.com/vgharinero)
