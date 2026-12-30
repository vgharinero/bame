# @bame/core

**Zero-dependency, type-safe turn-based game engine with lobbies, player profiles, secret state projection, deterministic RNG, and authoritative HTTP + SSE transport.**

`@bame/core` uses only standard Web APIs (`crypto`, `fetch`, `Request`, `Response`, `ReadableStream`) and has **0 runtime dependencies** and **0 `node:*` imports**—meaning your game definitions run identically in Browsers, Node.js, Next.js App Router, Cloudflare Workers, Bun, and Deno.

---

## Installation

```bash
pnpm add @bame/core
# or
npm install @bame/core
```

---

## 1. Define a Game (`defineGame`)

Write your game rules as named, pure TypeScript functions and pass them to `defineGame`:

```ts
import {
	defineGame,
	invalid,
	keepTurn,
	type EndIfContext,
	type MoveContext,
	type SetupContext,
	type ViewContext,
} from '@bame/core';

export interface GuessState {
	secret: number;
	guesses: number[];
	hint: 'higher' | 'lower' | 'correct' | null;
}

export type GuessView = Omit<GuessState, 'secret'>;

function setup({ random }: SetupContext): GuessState {
	return {
		secret: random.int(1, 20), // Deterministic seeded RNG
		guesses: [],
		hint: null,
	};
}

function guess({ state }: MoveContext<GuessState>, value: number) {
	if (!Number.isInteger(value) || value < 1 || value > 20) {
		return invalid('Enter a whole number between 1 and 20');
	}
	state.guesses.push(value);
	if (value === state.secret) {
		state.hint = 'correct';
		return;
	}
	state.hint = value < state.secret ? 'higher' : 'lower';
	return keepTurn(); // Keep the turn on the current player
}

// Project state per player so secrets never leak to clients
function view({ state }: ViewContext<GuessState>): GuessView {
	return {
		guesses: state.guesses,
		hint: state.hint,
	};
}

function endIf({ state, player }: EndIfContext<GuessState>) {
	if (state.hint === 'correct') return { winner: player.id };
	if (state.guesses.length >= 5) return { winner: null };
	return undefined;
}

export const guessNumber = defineGame({
	name: 'guess-number',
	players: 1, // Number (e.g. 1 or 2) or range ({ min: 2, max: 4 })
	setup,
	moves: { guess },
	view,
	endIf,
});
```

**Checking moves on the client (`canMove`):** a game without a `view` needs nothing else, because players receive the state and the match `config` and the client runs the real rules. A game with a `view` sends only what that returns, so define `checkMove(view, move, args)` for it, and return from `view` whatever part of the config it needs.

### Turn Control & Advanced Board Game Features
- **Default behavior:** After any valid move by the active player, the turn advances clockwise to the next player (`turn.number` increments).
- **`keepTurn()` (`ctx.keepTurn()` or `return keepTurn()`)**: Keep the turn on the current player (for multi-action turns like `reinforce` $\to$ `attack` $\to$ `fortify`, build-and-trade turns, or singleplayer puzzles).
- **`endTurn(nextPlayerId?)` (`ctx.endTurn(nextPlayerId)` or `return endTurn(nextPlayerId)`)**: Explicitly advance the turn, optionally jumping directly to `nextPlayerId` (unlocking snake-draft placement $1 \to 2 \to 3 \to 3 \to 2 \to 1$, reversed or skipped turns, and time-track turn orders).
- **Out-of-Turn & Simultaneous Moves (`turn: { allowOutOfTurn }`)**:
  - `turn: { allowOutOfTurn: true }` — Any player can make any move at any time. Two moves sent at the same instant still conflict and one must be retried; when everyone answers the same question, use `waitFor` instead, and when the first to act wins, `raceMoves`.
  - `turn: { allowOutOfTurn: ['acceptTrade', 'discardCards'] }` — Specific moves can be called by non-active players during another player's turn (e.g. accepting a market offer or discarding cards after a forced-discard event), while keeping the turn on the active player!
- **Simultaneous answers (`ctx.waitFor(ids | 'all' | 'opponents' | null)`)**: Ask several players at once (a discard, a vote, a hidden choice as in *Rock-Paper-Scissors* or *7 Wonders*). Awaited players may act out of turn, and their answers never conflict with each other, even when all arrive together.
  - After each answer, call `waitFor` with the players still missing, and `waitFor(null)` after the last one.
  - `waitFor` keeps the current turn open. To start the next turn with a question ("new round, everyone picks a card"), also end the turn in the same move, in either order: `waitFor('all'); return endTurn();`. A question left open by an earlier move is dropped when the turn ends.
  - When an answer changes what the others are deciding (someone raises, tips or counter-offers), pass `waitFor(ids, { newQuestion: true })`: answers sent before they saw it are rejected with `CONFLICT`. Asking someone new, or the player who just answered, counts as a new question by itself.
- **Who starts (`firstTurn`)**: `firstTurn: ({ state, players, config, random }) => ({ playerId })` picks the opening player (default: the first seat, which is the lobby host). Return `{ waitFor: 'all' }` to open with a simultaneous choice.
- **Results (`endIf`)**: Return `{ winner: id }` for one winner, or `{ winners: ids }` for teams, co-op games and shared victories: everyone listed won and everyone else lost, so `{ winners: [] }` means everybody lost. `{ draw: true }` and `{ winner: null }` are a draw for every player. All accept `scores`, `rankings` and `reason`. A `winners` list naming someone who is not in the match rejects the move with `UNKNOWN_PLAYER`. `playerOutcome(result, playerId)` answers `'win' | 'loss' | 'draw'`, and `resultWinners(result)` lists the winners of any result; player stats use the same rule.
- **Leaving (`onForfeit`)**: By default a forfeit ends the match: a single remaining opponent wins, and with more nobody does. Define `onForfeit` to let the others play on, because the rules must cope with an empty seat. It runs as long as anyone else remains, and then `endIf` runs. If `endIf` gives no result, two or more players play on and a single one wins, so a co-op or team game should return its own result there, e.g. `{ winners: [] }` when a partner leaves. The handler gets a move context whose `player` is the leaver, already eliminated and no longer awaited. Use it to return their cards or finish what they were blocking:

  ```ts
  onForfeit: ({ state, player }) => {
  	state.deck.push(...state.hands[player.id]);
  	delete state.hands[player.id];
  },
  ```

  Rules that count players must skip `turn.eliminated` from then on.
- **Time limits (`turnTimeout`)**: The server acts for players who do not:

  ```ts
  turnTimeout: {
  	ms: ({ config }) => config.secondsPerTurn && config.secondsPerTurn * 1000, // or a number; undefined = no limit
  	action: ({ state, player }) => ({ move: 'pass' }), // any of your moves with args, or 'forfeit'
  },
  ```

  Each turn and each `waitFor` question gets this long. A question pauses the turn, which goes on with the time it had left once the others have answered. If the turn's owner ends or replaces the question themselves, the wait counts against their turn, up to half of what it had left; undoing a move that ended the turn works the same way. The move goes through the normal rules and history, with `ctx.timedOut` set. Views carry `deadline` (epoch ms) for countdowns. The limit is applied when anyone reads or acts on the match, and client stores refetch at the deadline, so one open client is enough. For matches nobody has open, run `bame.matches.expireDue()` on the server from a cron job or `setInterval`.
- **Chess clocks (`turnTimeout.bank`)**: A thinking-time budget per player for the whole match, alone or next to `ms`:

  ```ts
  turnTimeout: {
  	bank: { ms: 5 * 60_000, incrementMs: 3000 }, // ms may be a function of the lobby config, as above
  	action: ({ clock }) => (clock === 'bank' ? 'forfeit' : { move: 'pass' }), // clock: 'turn' (ms) or 'bank'
  },
  ```

  A bank runs only while the match waits on its player, so several run at once during a question, and only the player whose bank is empty is acted for. `incrementMs` is added when a turn ends, once per turn, to each player who acted while awaited. If the action does not forfeit, the player goes on with `incrementMs` or ten seconds, whichever is more, each time their bank runs out. Undoing a move gives no time back.

  Views carry `banks` (ms left per player as of `updatedAt`) and `deadline` is the first limit or bank to run out. Draw each clock on a local timer with `bankLeft(view, playerId)`. Matches already under way when you add a bank play on without one.
- **Free moves (`turn: { freeMoves: ['sandboxEdit'] }`)**: Listed moves (editor commands, annotations) may be called out of turn, never count toward `movesPerTurn` and never end the turn unless they return an explicit `endTurn()`.
- **Free-for-all (`turn: { raceMoves: ['grab'] }`)**: Free moves that players race to make: *Snap*, *Dobble*, buzzers, real-time auctions. They are never rejected with `CONFLICT` for being late. Each one is decided by its own rules against the state at that moment, whatever its player had seen, so the first to arrive wins:

  ```ts
  turn: { raceMoves: ['grab'] },
  moves: {
  	grab: ({ state, player }, cardId: string) => {
  		if (state.card?.id !== cardId) return invalid('That card is gone'); // a late tap must not take the next card
  		if (state.takenBy) return invalid('Somebody was faster');
  		state.takenBy = player.id;
  	},
  },
  ```

  - In exchange, the move must check everything against the current state. Pass what the player was reacting to (the card's ID, the bid they are raising) and reject the move if it has changed.
  - Every accepted race move is a new version, so ordinary moves sent before seeing it still conflict.
  - They leave time limits and open `waitFor` questions as they were: answers other players are preparing stay valid. If a race move changes what those players are deciding, call `waitFor(ids, { newQuestion: true })` in it.
- **In-Game Notifications (`ctx.notify`) & Multi-Day Async Play (`matches.list`, `hooks`)**:
  - Call `ctx.notify({ to: 'opponents', type: 'trade_offer', message: '...' })` inside any move to broadcast real-time notifications (`bame.matches.subscribeNotifications(userId, cb)`).
  - Query a returning player's active multi-day matches via `await bame.matches.list({ userId: 'alice', status: 'active' })`, or only those that need an answer with `waitingForUserId: 'alice'`. A user's matches are those where they control a seat now. The most recently updated come first.
  - Long lists come in pages: `limit` sets the size and `after` takes the last match of the previous page. A page shorter than `limit` is the last one. Through `createBameClient` a page has 100 matches unless you ask for fewer; server code gets every match unless it passes a `limit`.

    ```ts
    const page = await bame.matches.list({ userId: 'alice', status: 'finished', limit: 20 });
    const next = await bame.matches.list({ userId: 'alice', status: 'finished', limit: 20, after: page.at(-1) });
    ```

  - The database does this filtering, and that of `expireDue()`, in every official storage adapter. Redis, Supabase and Firestore need one setup step for it; see their READMEs.
  - Pass `hooks: { onMove, onNotify }` to `createBame({ ... })` on your server to trigger emails, web push notifications, or webhooks when a player's turn begins or a market offer is proposed.
- **`invalid(reason)` (`ctx.invalid(reason)` or `return invalid(reason)`)**: Reject an illegal move with a human-readable error message without mutating state or advancing the turn.

### Structured errors

Rules and validators can return language-independent error codes and JSON parameters:

```ts
return invalid({ code: 'NOT_ENOUGH_RESOURCES', params: { required: 3 } });
```

Failed move results carry `{ ok: false, error, code, params }`. `validateArgs` and
`validateConfig` accept the same structured input. Lobby/service exceptions use
`BameError`; HTTP clients preserve metadata on `BameTransportError`.
`getErrorDetails(error)` reads `{ code, params }` from either exceptions or results.
Render the code in the UI using your own copy; an optional `message` supplies a
fallback. Existing string errors and the `error` string field remain supported.

### Extending a finished game (`extendGame`) & restoring raw matches (`restoreMatch`)

`extendGame(game, extension)` layers extra state (`setup`), moves (added or wrapping the base ones), `validateArgs`/`checkMove`/`endIf` middleware (`next` = base), `beforeMove`/`afterMove` hooks, view transforms (`view.before`/`view.after`) and merged turn options onto any game. The result is a normal `Game` named `${base}-${extension.name}`; sandboxes, tutorials and puzzle modes are built on it.

```ts
const tutorial = extendGame(risk, {
	name: 'tutorial',
	checkMove: (view, move, args, next) =>
		move === 'attack' && args[0] !== 'alaska' ? 'denied' : next(view, move, args),
});
```

`restoreMatch(game, { players, config, seed, rngState, state, turn, ... })` rebuilds a `Match` from raw data without replaying history; later moves stay deterministic. Pass the original `randomProviderId` too so the random stream continues unchanged.

---

## 2. Test Your Game Headlessly (`@bame/core/testing`)

Use `simulate()` in Vitest or Jest to test your game rules synchronously without spinning up lobbies or servers:

```ts
import { simulate } from '@bame/core/testing';
import { guessNumber } from './game';

const match = simulate(guessNumber, {
	players: ['alice'],
	seed: 'fixed-test-seed',
});

// Full authoritative state is inspectable in tests
const secret = match.state.secret;

// Projected player view hides `secret`
const aliceView = match.view('alice');
console.log('secret' in aliceView.state); // false

match.move('alice', 'guess', secret);
console.log(match.status); // 'finished'
console.log(match.result); // { winner: 'alice' }
```

`checkReplayConsistency(game, match)` replays the history twice and reports the first step where the runs diverge (e.g. a `Math.random()` inside a move): `{ ok: false, step, diff }`.

### Replay, time travel, snapshots & scenarios (`@bame/core/replay`)

```ts
import { createTimeline, forkMatch, exportSnapshot, importSnapshot, diffState, defineScenario, runScenario } from '@bame/core/replay';

const timeline = createTimeline(game, match);    // checkpointed, read-only scrubbing
timeline.at(120); timeline.diff(119, 120);       // moves that no longer apply are skipped and listed in `timeline.broken`
const branch = timeline.fork(120);               // = forkMatch(game, match, 120): what at(120) shows, as a new version; pure

const json = exportSnapshot(game, match, { label: 'bug #142' });   // log + raw state
const { match: restored, via } = importSnapshot(game, json);       // 'replay', or 'state' when rules changed

const opening = defineScenario(game, { id: 'opening', label: 'Opening', players: ['p1', 'p2'],
	script: [['p1', 'place', 4], ['p2', 'place', 0]] });            // [playerId, move, ...args]
const m = runScenario(opening, { seed: 'bug-142' });              // throws ScenarioError with the step index
```

To put a fork, an imported snapshot or a scenario back into a running local runtime, create it with `createBame({ games, allowMatchLoad: true })`: `bame.matches.getFull(id)` returns the raw match and `bame.matches.load(match)` validates it, replaces (or creates) the match under its id with a newer version and notifies subscribers. Never enable it on a server.

---

## 3. Run Locally with Lobbies, Matches & Profiles (`createBame`)

```ts
import { createBame, memoryRealtime, memoryStorage } from '@bame/core';
import { nim } from './game';

const bame = createBame({
	games: [nim],
	storage: memoryStorage(),   // Or localFileStorage / supabaseStorage / firestoreStorage
	realtime: memoryRealtime(), // Or supabaseRealtime
});

// 1. Create a public or private lobby (private lobbies generate a 6-char code)
const lobby = await bame.lobbies.create({
	userId: 'alice',
	game: 'nim',
	isPrivate: true,
});

// 2. Join by lobby ID (public) or 6-char code (private)
await bame.lobbies.joinByCode({ userId: 'bob', code: lobby.code! });

// 3. Start the match
const match = await bame.lobbies.start({ userId: 'alice', lobbyId: lobby.id });

// 4. Subscribe to player-specific realtime match views
const unsub = bame.matches.subscribe(match.id, 'bob', (view) => {
	console.log('Bob sees state:', view.state, 'Turn:', view.turn);
});

// 5. Submit moves
await bame.matches.move({
	userId: 'alice',
	matchId: match.id,
	move: 'take',
	args: [3],
});

// 6. Inspect player profiles (wins/losses/draws are recorded automatically when a match finishes)
const aliceProfile = await bame.profiles.get('alice');
console.log(aliceProfile?.stats);
```

---

## 4. Run an Authoritative Online Server (`createBameHandler` & `createBameClient`)

For online games with hidden information (cards, fog of war, simultaneous secret choices) or strict anti-cheat, run `bame` on a server and expose it via `createBameHandler(bame)`:

### Server (Next.js App Router `app/api/bame/route.ts` or Cloudflare Worker)
```ts
import { createBame, createBameHandler } from '@bame/core';
import { rockPaperScissors } from '@/game';

const serverBame = createBame({ games: [rockPaperScissors] });

// Exports GET (SSE realtime stream) and POST (JSON-RPC commands)
// Optional: pass `{ getUserId: async (req) => ... }` to verify session cookies or JWTs and prevent impersonation!
// Optional: pass `allowedOrigins` as a static array or `(origin, req) => boolean` predicate for proxies/tunnels!
export const { GET, POST } = createBameHandler(serverBame, {
	getUserId: async (req) => {
		// Return the authenticated user's ID from your auth provider (or omit `getUserId` and set `unsafeTrustClientIds: true` for guest play)
		return req.headers.get('x-user-id');
	},
	allowedOrigins: (origin) => origin === 'https://play.example.com',
});
```

*(For a standalone Node.js HTTP server, see `listenBameServer` in [`@bame/server-node`](../server/node/README.md). Custom endpoints can reuse `isOriginPermitted(req, allowedOrigins)` for matching origin checks, and server hooks can use `getNewlyWaitingPlayers(event)` and `createWebhookDispatcher(url)` for async notifications.)*

**Games without a `view` send their whole state to every player.** Outside production, `createBameHandler` warns about each one. Define a `view` if anything is hidden, or set `publicState: true` in `defineGame` if nothing is.

### Client (Browser or Node.js Terminal)
```ts
import { createBameClient } from '@bame/core';

// Implements the exact same `BameRuntime` interface (`lobbies`, `matches`, `profiles`)!
const bameClient = createBameClient({ url: '/api/bame' });
```

### Limiting Requests (`rateLimit`)
Bame does not limit requests by itself, because only you know how to tell your callers apart. Limit at least the join codes, which could otherwise be guessed:

```ts
createBameHandler(serverBame, {
	getUserId,
	// `allow` stands for your own limiter; `false` answers with status 429 (`TOO_MANY_REQUESTS`)
	rateLimit: ({ request, action }) =>
		action === 'lobbies.previewByCode' || action === 'lobbies.joinByCode'
			? allow(request.headers.get('x-real-ip'), { perMinute: 20 })
			: true,
});
```

`action` is the service and method (`'matches.move'`), or `'subscribe'` for a live stream. Only trust an IP header that your own proxy sets.

### Leaderboard (`profiles.list`)
It names every player, so only signed-in users can read it. Pass `publicLeaderboard: true` to `createBameHandler` to show it to everyone. It comes in pages: `profiles.list({ limit: 20, after: lastProfileOfThePreviousPage })`, and a client gets 100 at most per call. A single profile (`profiles.get(id)`) needs no session.

### Spectators (`canSpectate`)
By default only players can read a match. Pass `canSpectate` to let others watch it live:

```ts
createBameHandler(serverBame, {
	getUserId,
	canSpectate: ({ userId, match }) => (match.config as MyConfig).isPublic, // userId is null when signed out
});
```

An allowed spectator uses `matches.get`, `matches.subscribe` and the client stores like anyone else, with their own user ID or without one (`matches.subscribe(id, null, cb)`), and gets `view({ playerId: null })`. They cannot open a player's stream, make moves, or appear in the match's presence. Open streams check `canSpectate` again before every update and every 15 seconds, and close with `FORBIDDEN` once it returns `false`; what was already sent stays with the client.

**Handle `playerId: null` in `view`** and hide every secret there: spectators see exactly what it returns, and without a `view` they see the whole state. If it throws, players are not affected, spectators get no update and the error goes to `createBame({ onError })`. `defineGameContract` checks this view too.

In process (`createBame`) there is no `canSpectate`: the calling code is trusted, and any user ID without a seat gets the spectator view.

### Handing a Seat to Someone Else (`matches.assignSeat`)
When a player goes away, another person or a bot can continue for them:

```ts
await serverBame.matches.assignSeat({ matchId, playerId: 'alice', userId: 'carol' });
```

Carol gets everything the seat has (its private view, moves, undo, forfeit, notifications, the thinking time left) and its result goes to her profile. Alice is left as a spectator at once, on her open streams too: they switch to the spectator view if `canSpectate` allows her, and close with `FORBIDDEN` otherwise. Hand the seat back with `userId: 'alice'`. It fails with `UNKNOWN_PLAYER`, `PLAYER_ELIMINATED`, `MATCH_FINISHED`, or `ALREADY_SEATED` when that user already has another seat, since a user controls at most one.

**A seat is not a user.** `players[].id` is the seat, permanent and the only identity your rules, turns, history and results ever see. `players[].userId` appears only on a seat someone else took over. So:
- On clients, compare turns with `view.playerId` (the viewer's seat), never with the signed-in user's ID. The client stores already do.
- For a seat's name, avatar or presence use `controllerOf(view, playerId)`. `seatOf(match, userId)` goes the other way.
- Hooks receive seats: in `onNotify` alert `notification.toUserIds ?? notification.toPlayerIds`, and in `onMove` use `controllerOf(event.match, id)`.

`assignSeat` checks no permission, so remote clients cannot call it and `createBameClient` does not have it. Decide who may in an endpoint of your own, e.g. the lobby host replacing an absent player with a bot:

```ts
const match = await serverBame.storage.get<Match>('matches', matchId);
const lobby = match && (await serverBame.storage.get<Lobby>('lobbies', match.lobbyId ?? match.id));
if (!match || lobby?.hostId !== sessionUserId) return new Response(null, { status: 403 });
const { entries } = await serverBame.presence.get(matchPresenceScope(matchId));
if (entries[controllerOf(match, playerId)]?.status === 'online') return new Response(null, { status: 409 });
await serverBame.matches.assignSeat({ matchId, playerId, userId: 'bot-1' }); // then run the bot on your server
```

To let players pass on only their own seat, take it from the session instead: `playerId: seatOf(match, sessionUserId)?.id`.

The change is not a move: it is not in the history, cannot be undone with `undo`, and survives undo, replays, forks and snapshots. The lobby does not change either: its members, and so the next `rematch`, are still the original people. Whoever stood in joins the reopened lobby like anyone else, and the host can `kick` a member who is gone.

### App Version Tracking & Update Detection
Every `createBameHandler` and `createBameClient` supports optional `appVersion?: string | AppVersionInfo` for zero-config or host-injected build version tracking:

- **Server (`createBameHandler`):** Reads `options.appVersion`, falling back to `process.env.BAME_APP_VERSION` or `globalThis.__BAME_APP_VERSION__`. Attaches `X-Bame-Version` (with `Access-Control-Expose-Headers` when CORS is active) and serves `GET /api/bame?meta=version` with `Cache-Control: no-store`.
- **Client (`createBameClient`):** Reads `options.appVersion`, falling back to `globalThis.__BAME_APP_VERSION__` or `process.env.NEXT_PUBLIC_BAME_VERSION`. Tracks `X-Bame-Version` on every response without failing normal requests, and exposes `checkVersion()`, `getVersionState()`, and `subscribeVersion(cb)`.

**Next.js App Router (`next.config.ts` + Route Handler + Provider):**
```ts
// next.config.ts
import { resolveAppVersion } from '@bame/core/version';
import type { NextConfig } from 'next';

const appVersion = resolveAppVersion();

const nextConfig: NextConfig = {
	env: {
		BAME_APP_VERSION: JSON.stringify(appVersion),
		NEXT_PUBLIC_BAME_VERSION: JSON.stringify(appVersion),
	},
};

export default nextConfig;
```
Or pass `appVersion` explicitly to `createBameHandler(bame, { appVersion, ... })` and `createBameClient({ url: '/api/bame', appVersion })` / `<BameProvider appVersion={appVersion}>`.

**Security Guarantee:** `createBameHandler` never transmits `seed`, `rngState`, or raw `Match.state` over the wire. Every `matches.get`, `matches.move`, and SSE push is filtered through your game's `view({ state, playerId })` function for that specific player.

**Randomness:** the `random` in `setup` and moves is a SHA-256 stream keyed by the match seed, so seeing past rolls does not help predict future ones. That holds only while the seed is secret: leave `seed` unset in real matches (it defaults to a random UUID) and set it only in tests. `createGameRandom(seed)` is a separate, fast but predictable generator for bots and previews; don't use it for dice or decks. Matches created before this generator (`randomProviderId: 'mulberry32-v1'`) keep their old one until they end.

### Lobby Lifecycle & Invitation Previews
- `lobbies.leave({ userId, lobbyId })` removes the caller and transfers host ownership to the next member if needed.
- `lobbies.kick({ userId, lobbyId, targetUserId })` *(host only, while open)* removes another waiting member without closing the room; repeated kicks are idempotent.
- `lobbies.close({ userId, lobbyId })` *(host only)* persists/publishes a `closed` lobby snapshot without deleting completed matches; closed rooms cannot be joined or started.
- `lobbies.start({ userId, lobbyId })` *(host only)* is idempotent on repeated calls and returns the existing active match.
- `lobbies.rematch({ userId, lobbyId, matchId })` *(host only, after completion)* reopens the same room with its members, readiness, code, and config for a new match. Someone who only took over a seat (`matches.assignSeat`) is not a member.
- `lobbies.previewByCode(code)` inspects an open invitation without joining it (returning game/player limits and member names/avatars while redacting config, readiness, stats, and match state; returns `null` when closed, started, missing, or ambiguous).

### Remote Client Identity, Deadlines & Cancellation
- Private lobby subscriptions require an explicit caller (`lobbies.subscribe(id, cb, { userId })` or client-wide `userId`). Authenticated servers verify session credentials rather than trusting client-supplied IDs.
- `createBameClient({ url, requestTimeoutMs })` defaults to a `15000`ms end-to-end RPC deadline (`false` disables it); SSE connection establishment shares the same timeout while active streams stay open.
- `client.withOptions({ signal, requestTimeoutMs })` returns an isolated scoped runtime without mutating the original client.
- Transport errors distinguish `REQUEST_TIMEOUT`, `REQUEST_ABORTED`, and `TRANSPORT_ERROR`, preserving `httpStatus` on `BameTransportError` and reusing `requestId` on safe mutation retries. Dynamic `headers` callbacks re-run per RPC and SSE reconnect.

---

## 5. Optional Authoring & Composition Patterns (`@bame/core/patterns`)

For multi-variant or hidden-information board games, `@bame/core/patterns` provides zero-dependency, opt-in helpers that leave `defineGame` minimal:

- **Standard Schema & validation** (`StandardSchema`, `createStandardSchema`, `parseSchema`, `safeParseSchema`, `isValidSchema`, `isValidIdentifier`): Works synchronously with Valibot v1, Zod, ArkType, or built-in validators.
- **Declarative settings & UI metadata** (`defineSettings`, `describeConfiguration`, `setting`, `numberField`, `booleanField`, `textField`, `choiceField`, `listField`, `targetField`, `applyLiveSettings`): Unites defaults, `'setup' | 'live'` scope, validation (`parse`, `parsePartial`, `resolve`), and JSON-serializable field metadata (`min`, `max`, `step`, `unit`, `visibleWhen`, `options`, `target`). `targetField(kind)` declares a board-picked id (`kind` is game-defined); `applyLiveSettings(bundle, current, patch)` validates a mid-match patch atomically and rejects changes to non-`live` settings.
- **Modular expansion composition** (`configureModules`, `compileCatalog`): Resolves module `dependencies` in topological order, checks cycles and `incompatibleWith`, validates module `settings`, applies `contributions`, `remove`, `patches`, `overrides`, `defaults`, `messages`, `hooks`, and freezes the compiled catalog.
- **Typed action definitions** (`defineAction`, `createActionDefiner`, `parseActionPayload`, `safeParseActionPayload`, `resolveActionInteraction`): Infers payload input/output types across `execute`, `canPerform`, and `ai` from `schema` with domain-parameterizable `ActionInteraction` descriptors (`'board' | 'confirm' | 'custom' | 'fields'`).
- **Checkpoint snapshot undo** (`withCheckpointUndo`, `captureCheckpoint`, `restoreCheckpoint`, `clearCheckpoint`, `hasCheckpoint`, `stripCheckpoint`): Hidden-information-safe alternative to replay undo that captures pre-move JSON snapshots only for `reversible` moves and clears them on irreversible moves or turn handoffs.
- **Serializable `MessageReference` formatting** (`resolveMessage`, `createMessageResolver`, `toMessageReference`, `isMessageReference`): Zero-dependency recursive interpolation for nested message references, arrays, and `{ playerId }` tokens.
- **Board-game primitives**: Seeded deck helpers (`createDeck`, `drawCards`, `discardCards`), atomic resource ledgers (`canAfford`, `addResources`, `spendResources`, `transferResources`), and bounded event logs (`appendBoundedLog`, `diffBoundedLog`).

---

## 6. Writing a Custom Storage or Realtime Adapter

Implement `Storage` for collections `'lobbies' | 'matches' | 'profiles'`. `withDocumentWrites` adds `create`, `update` and `delete` to your `commit`:

```ts
import { type Storage, validateBatch, withDocumentWrites } from '@bame/core';

export const myCustomStorage = (): Storage => withDocumentWrites({
	async get(collection, id) { /* ... */ },
	async find(collection, filter) { /* ... */ },
	async commit(operations) {
		// In one transaction: read the current documents, validateBatch(operations, current)
		// (throws VersionConflictError on a stale version), then write them all.
	},
	async findMatches(query) { /* optional, see below */ },
});
```

**`findMatches(query)`** is optional. Without it, `matches.list` and `matches.expireDue` load every match with `find` and filter in memory, which is right but slow with thousands of them. To let your database do it, store what `matchIndexEntries(doc)` returns with each match, in the same transaction, and answer a query by reading the entries under `matchQueryKey(query)`:

- Each entry is `{ key, at }`: a list the match belongs to and its place in it. Replace all of a match's entries on every write and remove them when it is deleted.
- Order by `at`, then by ID: newest first, or soonest first with `query.dueBy`, which also limits `at` to that time. Honour `limit` and `after`.
- Never return the entries with the document.
- Matches stored before you added this have no entries. Until you have indexed them, answer with `scanMatches({ find }, query)`.

If you wrap another adapter, pass its `findMatches` on, or leave it out to fall back to `find`.

**Check an adapter** with the contract the official ones pass. It cleans up after itself, so it can also run against a real database:

```ts
import { defineStorageContract } from '@bame/core/testing';

defineStorageContract({ name: 'my storage', storage: () => myCustomStorage() });
```

---

## License

[MIT](../../LICENSE)
