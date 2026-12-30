# @bame/storage-supabase

**Supabase Postgres storage and Realtime pub/sub adapters for [Bame](../../../README.md).**

Provides optimistic concurrency control (`expectedVersion` checks) backed by Postgres and low-latency broadcast channels via Supabase Realtime.

---

## Installation

```bash
pnpm add @bame/core @bame/storage-supabase @supabase/supabase-js
```

---

## 1. Database Schema Setup

Run the following SQL in your Supabase SQL Editor to create the `lobbies`, `matches`, and `profiles` tables:

```sql
create table if not exists public.lobbies (
  id text primary key,
  version integer not null default 1,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.matches (
  id text primary key,
  version integer not null default 1,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id text primary key,
  version integer not null default 1,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
```

Then run this, also **when upgrading** a project that already has the tables. It lets Postgres filter `matches.list` and `matches.expireDue`:

```sql
begin;

-- The users who control a seat now.
create or replace function public.bame_match_users(doc jsonb)
returns text[] language sql immutable parallel safe as $$
  select coalesce(array_agg(coalesce(p->>'userId', p->>'id')), '{}')
  from jsonb_array_elements(doc->'players') as p
$$;

-- Those among them the match is waiting for.
create or replace function public.bame_match_awaited(doc jsonb)
returns text[] language sql immutable parallel safe as $$
  select coalesce(array_agg(coalesce(p->>'userId', p->>'id')), '{}')
  from jsonb_array_elements(doc->'players') as p
  where doc->>'status' = 'active'
    and not coalesce(doc->'turn'->'eliminated' @> (p->'id'), false)
    and case
      when jsonb_array_length(coalesce(doc->'turn'->'waitingFor', '[]'::jsonb)) > 0
        then doc->'turn'->'waitingFor' @> (p->'id')
      else doc->'turn'->'currentPlayerId' = p->'id'
    end
$$;

alter table public.matches
  add column if not exists match_users text[]
    generated always as (public.bame_match_users(data)) stored,
  add column if not exists match_awaited text[]
    generated always as (public.bame_match_awaited(data)) stored,
  add column if not exists match_updated_at numeric
    generated always as ((data->>'updatedAt')::numeric) stored,
  add column if not exists match_deadline numeric
    generated always as (
      case when data->>'status' = 'active' then (data->>'deadline')::numeric end
    ) stored;

create index if not exists matches_match_users_idx
  on public.matches using gin (match_users);
create index if not exists matches_match_awaited_idx
  on public.matches using gin (match_awaited);
create index if not exists matches_match_updated_at_idx
  on public.matches (match_updated_at desc, id desc);
create index if not exists matches_match_deadline_idx
  on public.matches (match_deadline, id) where match_deadline is not null;

commit;

notify pgrst, 'reload schema';
```

- Postgres fills the columns of the matches already stored and keeps them right whatever version of this package writes a match, so you can run it before or after deploying. It rewrites the table and blocks it meanwhile: with many matches, choose a quiet moment.
- Without these columns everything still works, but each list reads the whole table, as before, and the server logs a warning.
- "Max rows" in the project's API settings (1000 by default) must be at least 500, the most this adapter asks for at a time. With less, long lists would be cut short.

---

## 2. Usage with `createBame`

```ts
import { createClient } from '@supabase/supabase-js';
import { createBame } from '@bame/core';
import { supabaseRealtime, supabaseStorage } from '@bame/storage-supabase';
import { rockPaperScissors } from './game';

const supabase = createClient(
	process.env.SUPABASE_URL!,
	process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export const bame = createBame({
	games: [rockPaperScissors],
	storage: supabaseStorage(supabase),
	realtime: supabaseRealtime(supabase),
});
```

---

## 3. Verified Bearer Token Authentication (`createSupabaseUserResolver`)

Use `createSupabaseUserResolver(supabase)` as `getUserId` in `createBameHandler` to authenticate `Authorization: Bearer <jwt>` headers and block player impersonation:

```ts
import { createBameHandler } from '@bame/core';
import { createSupabaseUserResolver } from '@bame/storage-supabase';

export const { GET, POST } = createBameHandler(bame, {
	getUserId: createSupabaseUserResolver(supabase),
});
```

`extractBearerToken(request)` is also exported if you need the raw token.

---

## License

[MIT](../../../LICENSE)
