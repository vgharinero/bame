# Server Backlog (`packages/server/`)

Existing: `@bame/server-node`, `@bame/server-vite`, `@bame/server-fastify`, `@bame/server-ws` *(Fetch runtimes like Next.js, Hono, Cloudflare Workers, Bun, and Deno already use `createBameHandler` from `@bame/core` directly.)*

## Remaining Ideas
- **Auth verifier presets** — Lightweight `getUserId(req)` helpers for JWT/JWKS, Clerk, Better Auth, and Auth.js/NextAuth (similar to `createSupabaseUserResolver` in `@bame/storage-supabase`).
- **Cookbook examples** — Minimal one-file route examples for Hono, Bun, Deno, and Cloudflare Workers.
