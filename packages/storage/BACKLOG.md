# Storage & Realtime Backlog (`packages/storage/`)

Existing: `@bame/storage-local`, `@bame/storage-sqlite`, `@bame/storage-redis`, `@bame/storage-supabase`, `@bame/storage-firestore` *(plus `memoryStorage` / `memoryRealtime` in `@bame/core`)*

## Remaining Ideas
- **`@bame/storage-sqlite` async/Turso driver** — Optional async adapter for `@libsql/client` (Turso) alongside `node:sqlite`.
- **`@bame/storage-postgres`** — Plain PostgreSQL (`pg` / `postgres.js` / Drizzle) with `LISTEN/NOTIFY` realtime, without requiring Supabase.
- **`@bame/storage-cloudflare`** — Cloudflare Durable Objects (per-lobby/match actor storage + hibernatable streams) and D1 adapter.
- **`@bame/storage-mongodb`** — MongoDB optimistic-concurrency `Storage` adapter.
