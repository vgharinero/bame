# @bame/vue

**Headless Vue 3 Composition API composables for [Bame](../../../README.md) turn-based games.**

Built as thin reactive wrappers over `@bame/vanilla` with full feature parity with `@bame/react`.

---

## Installation

```bash
pnpm add @bame/core @bame/vanilla @bame/vue vue
```

---

## Usage

```ts
// Root component
import { createBame } from '@bame/core';
import { provideBame } from '@bame/vue';

const bame = createBame({ games: [myGame] });
provideBame({ bame, userId: 'alice' });
```

```ts
// Child component
import { useLocalMatch } from '@bame/vue';

const { state, turn, status, moves, canMove, restart } = useLocalMatch(myGame, {
	players: ['alice', 'bob'],
	autoSwitchSeat: true,
});
```

---

## Composables

- **Provider**: `provideBame`, `useBame`, `useOptionalBame`
- **Match**: `useMatch`, `useLocalMatch`, `useMatchesList`, `useMoveAction`, `useMatchResult`, `resolveMatchResult`
- **Lobby**: `useLobby`, `useLobbySession`, `resumeLobby`, `readStoredLobbyId`, `writeStoredLobbyId`, `clearStoredLobbyId`
- **Profile & Presence**: `useProfile`, `useLeaderboard`, `useProfiles`, `usePresence`, `useNotifications`, `useAppVersion`
- **Session & Feeds**: `providePlayerNames`, `usePlayerNames`, `usePlayerName`, `useScopedSelection`, `useSessionRoster`, `resolveBotActor`, `useBotTurn`, `useLocalSession`, `useResponseWindow`, `usePassAndPlayGuard`, `useNoticeQueue`, `useEventTicker`
- **Browser**: `useClipboard`, `copyToClipboard`, `useStoredBoolean`, `useKeepAwake`, `useWakeLock`
