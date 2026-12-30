# @bame/storage-firestore

**Firebase Firestore transactional storage adapter for [Bame](../../../README.md).**

Implements Bame's `Storage` interface (`lobbies`, `matches`, `profiles`) using Firestore transactions (`runTransaction`) to guarantee atomic optimistic concurrency (`expectedVersion` checks).

---

## Installation

```bash
pnpm add @bame/core @bame/storage-firestore
```

---

## Usage with `createBame`

`@bame/storage-firestore` accepts any Firestore client implementing the minimal `FirestoreLike` interface (compatible with `firebase-admin/firestore` and modular wrappers):

```ts
import { createBame } from '@bame/core';
import { firestoreStorage } from '@bame/storage-firestore';
import { ticTacToe } from './game';

export const bame = createBame({
	games: [ticTacToe],
	storage: firestoreStorage(db),
});
```

Firestore accepts no array directly inside another, so this adapter stores such an array (e.g. a row of `board: [['x', null], ...]`) as `{ bameArray: [...] }` and turns it back when reading. It accepts no document over 1 MiB either, which limits a match with its whole history.

---

## Match lists

`matches.list` and `matches.expireDue` can read only the matches they return, through a `bameIndex` field that this adapter adds to every match it stores and removes from every match it returns. Until you complete these steps, on a new project too, each of those calls reads the whole `matches` collection:

1. Create the composite index, by adding it to `firestore.indexes.json` and running `firebase deploy --only firestore:indexes`. Wait until it is built.

   ```json
   {
     "indexes": [
       {
         "collectionGroup": "matches",
         "queryScope": "COLLECTION",
         "fields": [
           { "fieldPath": "bameIndex.keys", "arrayConfig": "CONTAINS" },
           { "fieldPath": "updatedAt", "order": "DESCENDING" }
         ]
       }
     ]
   }
   ```

   `expireDue` uses the index Firestore creates by itself for `bameIndex.deadline`, so do not exempt that field from indexing.

2. Once **every** server runs a version of this package with `indexMatches`, call it once from a script:

   ```ts
   console.log(await firestoreStorage(db).indexMatches()); // how many matches it had to index
   ```

   It reads every match, writes those without an up-to-date index, and records that it is done in `bame_meta/matchIndex`, which running servers notice by themselves. It rejects, changing nothing, if the composite index is missing.

It is safe to repeat. Call it again if a server with an older version has written matches since (e.g. after a rollback): until then those may be missing from lists.

---

## License

[MIT](../../../LICENSE)
