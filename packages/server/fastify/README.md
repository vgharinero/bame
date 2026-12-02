# @bame/server-fastify

**Fastify plugin & route handler adapter for [Bame](../../../README.md) (`createBameHandler`), supporting both JSON RPC (`POST`) and Server-Sent Events (`GET`).**

---

## Installation

```bash
pnpm add @bame/core @bame/server-fastify fastify
```

---

## Usage

```ts
import Fastify from 'fastify';
import { createBame, createBameHandler } from '@bame/core';
import { bameFastifyPlugin } from '@bame/server-fastify';

const bame = createBame({ games: [myGame] });
const handler = createBameHandler(bame);

const fastify = Fastify();
await fastify.register(bameFastifyPlugin, { handler, path: '/api/bame' });
await fastify.listen({ port: 4000 });
```
