# @bame/vanilla

**Framework-agnostic reactive client stores for [Bame](../../../README.md).**

Power plain TypeScript, canvas engines (Phaser, PixiJS, Three.js), or framework wrappers (`@bame/react`, `@bame/vue`, future `@bame/svelte` / `@bame/solid`) with zero UI dependencies.

---

## Installation

```bash
pnpm add @bame/core @bame/vanilla
```

---

## Domain Modules

- **Match (`match.ts`)**: `createMatchStore`, `createLocalMatchStore`, `createMatchesListStore`, `createMoveActionStore`, `resolveMatchResult`. To watch as a spectator, open `createMatchStore` with the ID of someone without a seat or omit `userId`. Your seat is `view.playerId`, which differs from `userId` after the server hands you someone else's
- **Lobby (`lobby.ts`)**: `createLobbyStore`, `createLobbySessionStore`, `resumeLobby`, `readStoredLobbyId`, `writeStoredLobbyId`, `clearStoredLobbyId`
- **Profile & Leaderboard (`profile.ts`)**: `createProfileStore`, `createLeaderboardStore`, `createProfilesStore`
- **Presence (`presence.ts`)**: `createPresenceStore`
- **Notifications (`notifications.ts`)**: `createNotificationsStore`
- **App Version (`version.ts`)**: `createAppVersionStore`, `resolveProviderAppVersion`
- **Session & Bots (`session.ts`)**: `deriveSessionRoster`, `resolveBotActor`, `createBotTurnController`, `createLocalSessionStore`, `createResponseWindowStore`, `createPassAndPlayStore`
- **Feeds (`feeds.ts`)**: `createNoticeQueueStore`, `createEventTickerStore`
- **Browser Utilities (`browser.ts`)**: `copyToClipboard`, `createClipboardStore`, `readStoredBoolean`, `writeStoredBoolean`, `subscribeStoredBoolean`, `createStoredBooleanStore`, `isWakeLockSupported`, `readKeepAwakePreference`, `setKeepAwakePreference`, `createKeepAwakeStore`, `createWakeLockController`
