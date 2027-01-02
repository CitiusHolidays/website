import { AsyncLocalStorage } from "node:async_hooks";
import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeObject } from "@/lib/runtimeValues";
import type { AnythingByName } from "./anything";

type StoredDocuments = AnythingByName;
interface Database {
  _documents: StoredDocuments;
  _lastCreationTime: number;
  _nextDocId: number;
  /** What each query still had to give. It is never thrown away by itself. */
  _queryResults: AnythingByName;
  _storage: Record<string, Blob>;
  _tableIds: Map<string, Set<string>>;
}
interface Runs {
  run: <Answer>(work: () => Promise<Answer>) => Promise<Answer>;
}

interface Inside {
  components: Record<string, { db: Database }>;
  scheduler: {
    anyFunctionsRunning: () => boolean;
    finishInProgressScheduledFunctions: () => Promise<void>;
  };
  /** The last save's own time. One that lies ahead would hold back whatever the next save schedules. */
  transactionManager: { _lastCommitTs: bigint };
}

/** convex-test keeps its databases to itself. The context it runs a call in holds them. */
export async function insideOf(backend: Runs) {
  let inside: Inside | null = null;
  const { run } = AsyncLocalStorage.prototype;
  function watched<Store, Result, Args extends unknown[]>(
    this: AsyncLocalStorage<Store>,
    store: Store,
    work: (...args: Args) => Result,
    ...args: Args
  ) {
    if (isRuntimeObject(store) && "components" in store) {
      inside ??= fromAny<Inside, object>(store);
    }
    return run.call(this, store, () => work(...args));
  }
  AsyncLocalStorage.prototype.run = fromAny<typeof run, unknown>(watched);
  try {
    await backend.run(() => Promise.resolve());
  } finally {
    AsyncLocalStorage.prototype.run = run;
  }
  // SAFETY: the function above sets it while `backend.run` runs, which the checker does not follow.
  const found = inside as Inside | null;
  if (!found) {
    throw new Error("convex-test no longer keeps its databases where flows look for them");
  }
  return found;
}

/** Documents are replaced and never changed, so a copy of the lists is a copy of the database. */
export function keepDatabases(databases: readonly Database[]) {
  const kept = databases.map((db) => ({
    _documents: { ...db._documents },
    _lastCreationTime: db._lastCreationTime,
    _nextDocId: db._nextDocId,
    _storage: { ...db._storage },
    _tableIds: new Map([...db._tableIds].map(([table, ids]) => [table, new Set(ids)])),
  }));
  return () => {
    for (const [index, db] of databases.entries()) {
      const copy = kept[index];
      if (copy) {
        Object.assign(db, {
          ...copy,
          _documents: { ...copy._documents },
          _storage: { ...copy._storage },
          _tableIds: new Map([...copy._tableIds].map(([table, ids]) => [table, new Set(ids)])),
        });
      }
    }
  };
}
