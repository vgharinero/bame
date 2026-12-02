# @bame/storage-sqlite

**SQLite ACID transactional `Storage` adapter for [Bame](../../../README.md), built on Node's native `node:sqlite` (`DatabaseSync`) with zero native addon dependencies.**

---

## Installation

```bash
pnpm add @bame/core @bame/storage-sqlite
```

*(Requires Node.js $\ge 22.5$ when opening files directly via `node:sqlite`, or pass any `SqliteDatabaseLike` instance such as `better-sqlite3`.)*

---

## Usage

```ts
import { createBame } from '@bame/core';
import { sqliteStorage } from '@bame/storage-sqlite';

const storage = sqliteStorage({ file: './data/bame.sqlite' });
const bame = createBame({ games: [myGame], storage });
```
