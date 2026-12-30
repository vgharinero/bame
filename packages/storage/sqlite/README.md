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

---

## Match lists

`matches.list` and `matches.expireDue` read only the matches they return, through a second table (`<tableName>_match_index`) written in the same transaction as each match.

**Upgrading:** nothing to run. Opening a database indexes the matches that are not in that table yet, which took about 3 seconds for 10,000 matches and happens once. Stop every process that uses an older version of this package first: matches it writes are missing from lists until the database is opened again.
