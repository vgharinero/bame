# @bame/server-ws

**WebSocket transport adapter for [Bame](../../../README.md), multiplexing RPC calls and realtime event streams over a single WebSocket connection.**

---

## Installation

```bash
pnpm add @bame/core @bame/server-ws ws
```

---

## Usage

### Server (`ws`)
```ts
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { createBame, createBameHandler } from '@bame/core';
import { attachBameWebSocketServer } from '@bame/server-ws';

const bame = createBame({ games: [myGame] });
const handler = createBameHandler(bame);

const server = createServer();
const wss = new WebSocketServer({ server, path: '/api/bame' });
attachBameWebSocketServer(wss, handler);
server.listen(4000);
```

To identify callers by their connection, pass `getRequestHeaders: (upgradeRequest) => ({ cookie: upgradeRequest?.headers.cookie ?? '' })`. Headers it returns win over the ones a client puts in its frames. Connections opened by pages of another site are then refused, as over HTTP. List your own front ends in `allowedOrigins` of `createBameHandler` if they are served from another host or port, or if a proxy changes the `Host` header.

### Client (`createBameClient`)
```ts
import { createBameClient } from '@bame/core';
import { createBameWebSocketFetch } from '@bame/server-ws';

const client = createBameClient({
	url: 'http://bame.ws/api/bame',
	fetch: createBameWebSocketFetch({ url: 'ws://localhost:4000/api/bame' }),
});
```
