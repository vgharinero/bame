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
