# Clients Backlog (`packages/clients/`)

Existing: `@bame/vanilla`, `@bame/react`, `@bame/vue`, `@bame/console`

## Framework Adapters
- **`@bame/svelte`** — Svelte 5 runes/store wrapper built on `@bame/vanilla`.
- **`@bame/solid`** — SolidJS signal primitives built on `@bame/vanilla`.
- **React Native / Expo support** — Verify `@bame/react` without DOM-only globals (`document.title`, `localStorage`) and add an `AsyncStorage` persistence adapter.

## Optional Headless Browser / Session Helpers (Midgatan Candidates)
*Low priority; evaluate cleanly before adding so `@bame/vanilla` / `@bame/react` / `@bame/vue` stay lean and symmetric:*
- **Mobile overlay back-button stack (`registerOverlayBackHandler`)** — Reference: `clans-of-midgatan/src/components/ui/overlay-history.ts` (History API sentinel closing stacked overlays sequentially on mobile Back without triggering Chromium history intervention).
- **Viewport / compact-layout browser stores** — Reference: `clans-of-midgatan/src/app/{useCompactLayout.ts,useViewportHeight.ts}` (`visualViewport` keyboard-open height tracking & compact media-query store).
- **Local seat roster + avatar collision helper** — Reference: `clans-of-midgatan/src/app/{local-lobby.ts,online-lobby.ts}` (complements `@bame/vanilla`'s `createLocalSessionStore` / `assignUniqueSlots` with host-first avatar deduplication).

## Explicitly Out of Scope (Keep in App Code)
- Do **not** extract Midgatan's opinionated React UI component kit (`Button`, `Select`, `Tabs`, `Accordion`, `Overlay`, `HudDialog`, `PreferencesPanel`) or game-specific motion/physics (`CardFan`, `CinematicBand`, `DiceFlight`, `ResourceFlight`, `ReservePlay`).
