# @bame/cli

**Official CLI project scaffolder for the [Bame](../../README.md) turn-based game engine.**

Quickly bootstrap a playable terminal game (`@bame/console`) or a Vite + React web game (`@bame/react` + `@bame/server-vite`) in seconds.

---

## Usage

Run directly with `npx` or `pnpm dlx`:

```bash
# Scaffold an interactive terminal game (Console template)
npx @bame/cli init my-game --template console

# Scaffold a Vite + React web game (React template)
npx @bame/cli init my-web-game --template react
```

### Options

| Flag / Argument | Description | Default |
| :--- | :--- | :--- |
| `<name>` | Target directory and package name for your new game project | *(Required)* |
| `-t, --template <type>` | Project template: `console` (`@bame/console`) or `react` (`@bame/react` + Vite) | `console` |

---

## What Gets Generated?

### 1. `--template console`
Generates a starter terminal game project with:
- `src/game.ts` — Clean `defineGame` definition with extracted top-level functions (`setup`, `take`, `endIf`).
- `src/game.test.ts` — Contract test using `defineGameContract` from `@bame/core/testing`.
- `src/play.ts` — Interactive terminal runner powered by `runConsoleGame` from `@bame/console`.
- `package.json` & `tsconfig.json` — Preconfigured with `pnpm play`, `pnpm test`, and `pnpm typecheck`.

### 2. `--template react`
Generates a Vite + React project with hotseat & online multiplayer wired out of the box:
- `src/game.ts` & `src/game.test.ts` — Pure game definition and contract test.
- `src/App.tsx` — Playable React UI wired with `<BameProvider>`, `useLocalMatch`, `useMatch`, `useLobby`, `useProfile`, and `useMatchResult` from `@bame/react`.
- `src/server/handler.ts` & `vite.config.ts` — Local `/api/bame` authoritative endpoint mounted via `bameVitePlugin()` from `@bame/server-vite`.
- `package.json` & `tsconfig.json` — Preconfigured with `pnpm dev`, `pnpm build`, `pnpm test`, and `pnpm typecheck`.

---

## License

[MIT](../../LICENSE)
