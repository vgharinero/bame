# @bame/react

**Headless React Provider, hooks, and control-flow primitives for [Bame](../../../README.md) turn-based games.**

`@bame/react` works seamlessly with both:
- **In-Browser Runtime (`createBame`)** for Singleplayer and Local Hotseat Multiplayer games.
- **Remote Authoritative Server Client (`createBameClient`)** for Online Multiplayer games where secret state and RNG stay on the server.

---

## Installation

```bash
pnpm add @bame/core @bame/react react
```

---

## 1. Provide the Bame Runtime (`<BameProvider>`)

### Option A: Local In-Browser Game (Singleplayer or Hotseat)
```tsx
import { createBame } from '@bame/core';
import { BameProvider } from '@bame/react';
import { ticTacToe } from './game';

const bame = createBame({ games: [ticTacToe] });

export default function App() {
	return (
		<BameProvider bame={bame} userId="Alice">
			<GameScreen />
		</BameProvider>
	);
}
```

### Option B: Online Server Multiplayer Game (Guest Mode or With Auth)
```tsx
import { createBameClient } from '@bame/core';
import { BameProvider } from '@bame/react';

// Connects to createBameHandler(serverBame) at /api/bame
const bameClient = createBameClient({ url: '/api/bame' });

export default function App({ session }: { session?: { id: string; name: string; avatar: string } }) {
	return (
		// If `userId` is omitted, <BameProvider> automatically generates & persists a guest ID in localStorage!
		// If `userId` and `profile` are passed from your Auth system (Clerk, NextAuth, Supabase), it syncs them automatically!
		<BameProvider
			bame={bameClient}
			userId={session?.id}
			profile={session ? { displayName: session.name, avatarUrl: session.avatar } : undefined}
			persist="local" // 'local' (default) | 'session' | false
		>
			<OnlineLobbyAndGame />
		</BameProvider>
	);
}
```

---

## 2. Hooks Reference

### `useLocalMatch(game, options?)`
Turnkey hook for **Singleplayer** and **Local Hotseat Multiplayer** games. Automatically creates a local lobby, joins all `players`, starts/restarts the match, and optionally switches the active seat in `<BameProvider>` on each turn (`autoSwitchSeat`):

```tsx
const {
	matchId,        // string | null
	state,          // TView | null
	turn,           // TurnState | null
	status,         // 'active' | 'finished' | null
	result,         // GameResult | undefined
	isMyTurn,       // boolean
	moves,          // Typed proxy: e.g. await moves.place(0)
	canMove,        // Dry-run check: e.g. canMove('place', 0) -> boolean
	undo,           // () => Promise<MoveResult>
	forfeit,        // () => Promise<MoveResult>
	startMatch,     // () => Promise<Match | null>
	restart,        // Alias for startMatch
} = useLocalMatch(ticTacToe, {
	players: ['Alice', 'Bob'], // Omit for 1-player solo games
	autoStart: true,           // Set to false to show a start button before starting
	autoSwitchSeat: true,      // Auto-advance BameProvider userId to turn.currentPlayerId
});
```

### `useMatch(game, matchId, optionsOrUserId?)`
Subscribes to a live `MatchView` (local or online) and returns a fully typed `moves` proxy inferred directly from `game`:

```tsx
const {
	view,           // MatchView<TView> | null
	state,          // TView | null
	turn,           // TurnState | null
	status,         // 'active' | 'finished' | null
	result,         // GameResult | undefined
	isMyTurn,       // boolean (status === 'active' && turn.currentPlayerId === activeUserId)
	isWaitingForMe, // boolean (true when it's your turn OR `turn.waitingFor` includes you during an interrupt!)
	loading,        // boolean
	acting,         // boolean (true while a move/undo/forfeit RPC is in flight)
	errorDetails,   // { code: string; params?: Record<string, unknown> } | null
	error,          // Last invalid() move message or network error
	moves,          // Typed proxy: e.g. await moves.place(0) or await moves.choose('rock')
	canMove,        // Dry-run check: e.g. canMove('place', 0) -> boolean
	undo,           // () => Promise<MoveResult> (when turn.allowUndo: true)
	forfeit,        // () => Promise<MoveResult> (resign/forfeit active match)
} = useMatch(rockPaperScissors, matchId);
```

Set `pollIntervalMs` to periodically fetch the latest match snapshot alongside
the realtime subscription. This helps clients recover when a proxy delays or
drops stream updates. Recovery polling is disabled by default.

Someone without a seat watches the match live if the server's `canSpectate` allows it:
`view.playerId` is `null`, `isMyTurn` and `isWaitingForMe` stay `false`, and moves return
`NOT_A_PLAYER`.

The server can hand a seat to another user mid-match (`matches.assignSeat`), so compare turns
with `view.playerId` (your seat), not with `userId`, and use `controllerOf(view, playerId)` from
`@bame/core` for the user behind a seat (name, avatar, presence).

### `useLobby(controlledLobbyId?)`
Subscribes to a lobby's realtime state (controlled or uncontrolled) and provides helpers to create, join by ID or 6-letter join code, toggle ready, leave, or start the match:

```tsx
const {
	lobby,          // Current Lobby object (or null)
	lobbyId,        // string | null
	matchId,        // string | null (populated once lobby.status === 'started')
	isHost,         // boolean
	isReady,        // boolean
	canStart,       // boolean
	loading,        // boolean
	acting,         // boolean
	errorDetails,   // Structured code and parameters, or null for string-only errors
	error,          // string | null
	create,         // ({ game, config, isPrivate }) => Promise<Lobby>
	join,           // (targetLobbyId?) => Promise<Lobby | null>
	joinByCode,     // (code: string) => Promise<Lobby>
	setReady,       // (ready: boolean) => Promise<Lobby | null>
	leave,          // () => Promise<Lobby | null>
	start,          // () => Promise<Match | null>
	reset,          // () => void
} = useLobby();
```

### `useLobbySession(initialLobby, options)` & Reload Helpers
Headless online lobby session controller managing waiting-room $\leftrightarrow$ match transitions, rematch resets, host close vs guest leave, and kicked/removed detection—alongside `resumeLobby`, `readStoredLobbyId`, `writeStoredLobbyId`, and `clearStoredLobbyId` for tab reload recovery:

```tsx
const {
	lobby,
	view,          // { screen: 'lobby' } | { screen: 'game'; matchId: string }
	canStart,
	acting,
	errorDetails,
	startMatch,
	leaveOrClose,
	kickPlayer,
	prepareRematch,
	returnToLobby,
	resumeMatch,
} = useLobbySession(initialLobby, {
	onClose: (reason) => {
		// reason: 'closed' | 'left' | 'removed'
	},
});
```

### `useProfiles(userIds, options?)`
Fetches and periodically refreshes profiles for a roster of user IDs without opening per-player SSE streams, keeping monotonic versions and retaining cached metadata on transient failures:

```tsx
const profiles = useProfiles(lobby.members.map((m) => m.userId), {
	pollIntervalMs: 5000,
});
```

### `usePresence(scope, options?)`
Subscribes to live `'online' | 'away' | 'offline'` presence for a lobby or match scope. Pass `playerIds` to pre-populate absent members as `'offline'`:

```tsx
const presence = usePresence(matchPresenceScope(matchId), {
	playerIds: state?.order,
});
```

### `useMatchesList(filter?)`
Fetches a player's active or finished matches (ideal for multi-day async game dashboards):

```tsx
const {
	matches,        // MatchView<TView>[]
	loading,
	error,
	refresh,        // () => Promise<MatchView<TView>[]>
} = useMatchesList({ status: 'active' });
```

The most recently updated come first, at most 100 from a server. Pass `limit` for fewer, and `after` (the last match of a page) to show the next page instead.

### `useNotifications(optionsOrUserId?)`
Subscribes to real-time in-game notifications (both custom `ctx.notify(...)` events and automatic `'your_turn'` alerts), with optional native Browser Desktop Notifications (`window.Notification`) and document tab title badges:

```tsx
const {
	notifications,      // GameNotification<TData>[]
	latest,             // GameNotification<TData> | null
	dismiss,            // (id: string) => void
	clear,              // () => void
	requestPermission,  // () => Promise<NotificationPermission | 'unsupported'>
} = useNotifications({
	browserNotifications: true, // Pops native OS/Browser notifications!
	updateDocumentTitle: true,  // Updates tab title to "(1) ..."
});
```

### `useProfile(targetUserId?)` & `useLeaderboard()`
Fetches and subscribes to a player's profile (`displayName`, `avatarUrl`, `stats`, and per-game `statsByGame`) or lists the top profiles:

```tsx
const { profile, stats, loading, updateProfile } = useProfile();
const { profiles, refresh } = useLeaderboard();
```

### `useAppVersion(options?)`
Reads build version info (from `<BameProvider appVersion={...}>`, `createBameClient`, `globalThis.__BAME_APP_VERSION__`, or `NEXT_PUBLIC_BAME_VERSION`) and detects when a deployed server is running a newer build. In online mode, checks `GET /api/bame?meta=version` on mount and tab focus/visibility (throttled to 30s by default), and reacts to `X-Bame-Version` headers on normal API calls. Works safely with local `createBame` runtimes without making network requests.

```tsx
const {
	appVersion,      // AppVersionInfo | null
	buildId,         // string | null (e.g. '0.1.0+cd8f0c0')
	label,           // string | null (e.g. 'v0.1.0 (cd8f0c0)')
	serverVersion,   // AppVersionInfo | null
	updateAvailable, // boolean
	checkForUpdate,  // () => Promise<BameVersionState>
	reload,          // () => void (calls window.location.reload())
} = useAppVersion();
```

---

## 3. UI Utility Hooks (`useMatchResult`, `usePassAndPlayGuard`)

`@bame/react` is a pure hooks & provider package — **zero wrapper JSX components**, matching `@bame/vue` and `@bame/vanilla` 1:1.

### `useLobby()`
Manages Create/Join Lobby -> Waiting Room -> Match transitions directly via hooks:

```tsx
import { useLobby } from '@bame/react';

function LobbyView() {
	const { lobby, matchId, isHost, canStart, create, joinByCode, start, leave, reset } =
		useLobby();
	// Render idle controls, waiting room, or match view with your own UI components
	return null;
}
```

### `useProfile()`
Reads a player's profile and W/L/D stats (global or per-game via `useProfile(userId, myGame.name)`):
```tsx
const { profile, stats } = useProfile('Alice', ticTacToe.name);
```

### `usePassAndPlayGuard()`
Hide the board between turns in hotseat games so players don't see each other's secret hands:
```tsx
const { isHidden, playerId, reveal } = usePassAndPlayGuard({
	currentPlayerId: turn?.currentPlayerId,
});

if (isHidden) {
	return <button type="button" onClick={reveal}>Reveal board for {playerId}</button>;
}
```

### `useMatchResult()` / `resolveMatchResult()`
Evaluates `{ outcome, winner, winners, result }` when `status === 'finished'` (or returns `null`). `outcome` is `'win'`, `'draw'` or `'loss'` (everybody lost, e.g. a co-op defeat). `winners` lists everyone who won; `winner` is `null` unless there is exactly one. For how it went for one player, use `playerOutcome(result, userId)` from `@bame/core`.
```tsx
const matchResult = useMatchResult(status, result);
if (matchResult) {
	return (
		<div>
			<p>{matchResult.outcome === 'win' ? `Won by ${matchResult.winners.join(', ')}` : matchResult.outcome === 'loss' ? 'Everybody lost!' : 'Draw!'}</p>
			<button type="button" onClick={restart}>Play Again</button>
		</div>
	);
}
```

---

## License

[MIT](../../../LICENSE)

`useLocalMatch`, `useMatchesList`, `useProfile`, and `useLeaderboard` also expose
`errorDetails`. Translate those codes at the UI boundary; existing `error` strings
remain available.
