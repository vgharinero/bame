# @bame/storage-redis

**Redis / Valkey `Storage` (atomic Lua batch commits) and `Realtime` pub/sub adapters for [Bame](../../../README.md).**

Compatible with `ioredis` and `node-redis` with zero runtime dependencies.

---

## Installation

```bash
pnpm add @bame/core @bame/storage-redis ioredis
```

---

## Usage

```ts
import Redis from 'ioredis';
import { createBame } from '@bame/core';
import { redisRealtime, redisStorage } from '@bame/storage-redis';

const client = new Redis(process.env.REDIS_URL);
const subscriber = client.duplicate();

const bame = createBame({
	games: [myGame],
	storage: redisStorage(client, { prefix: 'my-game', ttlSeconds: 86400 }),
	realtime: redisRealtime({ publisher: client, subscriber }),
});
```

---

## Match lists

`matches.list` and `matches.expireDue` read only the matches they return, through sorted sets (`<prefix>:idx:matches:*`) that the commit script updates together with each match. Every key of a prefix must live on one node: on Redis Cluster use a hash tag, e.g. `prefix: '{my-game}'`.

**Upgrading:** a database that already holds matches keeps reading all of them for every list, as before, until you index them. Once **every** server runs the new version, call this once from a script:

```ts
const storage = redisStorage(client, { prefix: 'my-game', ttlSeconds: 86400 }); // your usual options
console.log(await storage.indexMatches()); // how many matches it indexed
```

It is safe to repeat, and running servers notice by themselves. Call it again if a server with an older version has written matches since (e.g. after a rollback): until then those may be missing from lists. A new database does not need it.
