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

Run the following SQL in your Supabase SQL Editor, also **when upgrading** a project that already has the tables (it is safe to repeat). It creates the `lobbies`, `matches`, and `profiles` tables, closes them to browsers, makes writes of several documents atomic, and lets Postgres filter `matches.list` and `matches.expireDue`:

```sql
begin;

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

-- Only the server may use the tables: they hold hands, seeds and join codes.
alter table public.lobbies enable row level security;
alter table public.matches enable row level security;
alter table public.profiles enable row level security;
grant select, insert, update, delete
  on public.lobbies, public.matches, public.profiles to service_role;

-- Applies every operation of a batch, or none.
create or replace function public.bame_commit(operations jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  op record;
  changed integer;
begin
  for op in
    select
      position - 1 as index,
      o->>'type' as type,
      o->>'collection' as collection,
      coalesce(o->>'id', o->'doc'->>'id') as id,
      o->'doc' as doc,
      (o->'doc'->>'version')::integer as version,
      (o->>'expectedVersion')::integer as expected
    from jsonb_array_elements(operations) with ordinality as t(o, position)
    -- A fixed order, so that two batches never wait for each other.
    order by collection, id
  loop
    if op.collection not in ('lobbies', 'matches', 'profiles') then
      raise exception 'Unknown collection %', op.collection;
    end if;
    case op.type
      when 'create' then
        execute format(
          'insert into public.%I (id, version, data) values ($1, $2, $3)
           on conflict (id) do nothing', op.collection)
        using op.id, op.version, op.doc;
      when 'update' then
        execute format(
          'update public.%I set version = $2, data = $3
           where id = $1 and version = $4', op.collection)
        using op.id, op.version, op.doc, op.expected;
      when 'delete' then
        execute format(
          'delete from public.%I where id = $1 and version = $2', op.collection)
        using op.id, op.expected;
    end case;
    get diagnostics changed = row_count;
    if changed = 0 then
      raise exception 'Version conflict in %/%', op.collection, op.id
        using errcode = 'BM409', detail = op.index;
    end if;
  end loop;
end
$$;
revoke execute on function public.bame_commit(jsonb)
  from public, anon, authenticated;
grant execute on function public.bame_commit(jsonb) to service_role;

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
  add column if not exists match_game text
    generated always as (data->>'game') stored,
  add column if not exists match_status text
    generated always as (data->>'status') stored,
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
- Without this SQL everything still works as before, and the server logs a warning for each part that is missing: every list reads the whole table, and a write of several documents (starting a match, or finishing one with profiles) is made one by one. Others can then see it half done, and it stays half done if the server dies in between, e.g. a lobby that says it has started a match that does not exist.
- **Row level security matters.** By default Supabase lets anyone with the project's public (`anon`) key read and write every table without it, including each player's hidden state. The server needs the `service_role` (secret) key, which is exempt: with the public key it would find the tables empty. Do not add policies that let players read these tables.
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
