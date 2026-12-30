# Integration tests

Tests that cross package boundaries. Not published.

## Storage adapters on real databases

`npx vitest run` checks the adapters against in-memory stand-ins. The commands below run the same contract (`defineStorageContract`) on real databases. They are skipped unless you set these variables, and need `pnpm build` first.

`BAME_CLIENTS_FROM` is a folder where the database's client is installed, e.g. a game that uses it: this repository does not depend on any.

### Supabase

Needs Docker, `@supabase/supabase-js` in `BAME_CLIENTS_FROM`, and these two images (about 1 GB; nothing is downloaded for you):

```bash
docker pull public.ecr.aws/supabase/postgres:17.6.1.136   # or set BAME_POSTGRES_IMAGE
docker pull public.ecr.aws/supabase/postgrest:v14.13      # or set BAME_POSTGREST_IMAGE

BAME_CLIENTS_FROM=../my-game npx vitest run packages/integration/src/supabase.test.ts
```

It starts Postgres and PostgREST in throwaway containers, runs the SQL of `packages/storage/supabase/README.md` as it is written there, and checks the contract, upgrading older tables, who can read them, index use, and a whole game. It removes the containers at the end; if you interrupt it, the next run does, or:

```bash
docker rm --force --volumes bame-test-rest bame-test-db; docker network rm bame-test-net
```

### SQLite

On a real file, opened again for every call:

```bash
BAME_STORAGE_MODULE=packages/integration/storage/sqlite.mjs \
  npx vitest run packages/integration/src/storage-contract.test.ts
```

### Redis or Valkey

With `ioredis` in `BAME_CLIENTS_FROM`. Never point it at a Redis that matters:

```bash
docker run --detach --rm --name bame-test-redis --publish 127.0.0.1:47379:6379 redis:8

BAME_CLIENTS_FROM=../my-game BAME_REDIS_URL=redis://127.0.0.1:47379 \
BAME_STORAGE_MODULE=packages/integration/storage/redis.mjs \
  npx vitest run packages/integration/src/storage-contract.test.ts --testTimeout=60000

docker stop bame-test-redis
```

### Firestore emulator

With `firebase-admin` in `BAME_CLIENTS_FROM`. The emulator needs Java. In one terminal, from an empty folder:

```bash
echo '{ "emulators": { "firestore": { "port": 48080 }, "ui": { "enabled": false } } }' > firebase.json
npx firebase-tools emulators:start --only firestore --project demo-bame
```

In another:

```bash
BAME_CLIENTS_FROM=../my-game FIRESTORE_EMULATOR_HOST=127.0.0.1:48080 \
BAME_STORAGE_MODULE=packages/integration/storage/firestore.mjs \
  npx vitest run packages/integration/src/storage-contract.test.ts --testTimeout=60000
```

The emulator does not require composite indexes, so this does not check the one in the adapter's README.

### Your own adapter

Set `BAME_STORAGE_MODULE` to a module whose default export is a `Storage`, or a promise of one.
