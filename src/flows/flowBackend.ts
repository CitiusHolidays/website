import { fromAny } from "@total-typescript/shoehorn";
import type { ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName, makeFunctionReference } from "convex/server";
import { ConvexError, convexToJson, type JSONValue, jsonToConvex, type Value } from "convex/values";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";

export type FlowRpcKind = "action" | "mutation" | "query";
type Args = Record<string, Value>;

/** convex-test types its calls by the function named, which is only known here as the page asks. */
interface FlowBackendHandle {
  action: unknown;
  mutation: unknown;
  query: unknown;
}
type Ask = (reference: FunctionReference<FlowRpcKind>, args: Args) => Promise<Value>;

export interface BackendFailure {
  message: string;
  name: string;
}

interface TableTracker {
  tables: Set<string>;
  wildcard: boolean;
}

interface ReadSubscription {
  args: Args;
  error?: Error;
  key: string;
  listeners: Set<() => void>;
  readTables: Set<string> | null;
  readWildcard: boolean;
  reference: FunctionReference<"query">;
  value?: Value;
  valueText?: string;
}

interface PaginatedPageResult {
  continueCursor: string;
  isDone: boolean;
  page: Value[];
}

interface PaginatedWatchOptions {
  initialNumItems: number;
}

interface ConvexGlobalRuntime {
  Convex: {
    asyncSyscall: (op: string, args: string) => Promise<string>;
    syscall: (op: string, args: string) => string;
  };
}

let activeQueryDepth = 0;
let activeReadTracker: TableTracker | null = null;
let activeWriteTracker: TableTracker | null = null;

// Shared single-setImmediate batch queue coalesces concurrent asyncSyscall waves into one turn.
let batchWaiters: Array<() => void> = [];
let batchScheduled = false;

function waitBatchImmediate(): Promise<void> {
  return new Promise((resolve) => {
    batchWaiters.push(resolve);
    if (!batchScheduled) {
      batchScheduled = true;
      setImmediate(() => {
        batchScheduled = false;
        const waiters = batchWaiters;
        batchWaiters = [];
        for (const wake of waiters) {
          wake();
        }
      });
    }
  });
}

function extractQuerySourceTable(parsed: Record<string, JSONValue>): string | null {
  const { query } = parsed;
  if (!(query && isRuntimeObject(query) && !Array.isArray(query))) {
    return null;
  }
  const { source } = query;
  if (!(source && isRuntimeObject(source) && !Array.isArray(source))) {
    return null;
  }
  if (isRuntimeString(source.tableName)) {
    return source.tableName;
  }
  if (isRuntimeString(source.indexName)) {
    return source.indexName.split(".")[0] ?? null;
  }
  return null;
}

function parseSyscallPayload(jsonArgs: string): Record<string, JSONValue> {
  // SAFETY: convex-test serializes syscall arguments as JSON objects.
  return JSON.parse(jsonArgs) as Record<string, JSONValue>;
}

function recordReadSyscall(op: string, jsonArgs: string, tracker: TableTracker) {
  if (op === "1.0/queryStream" || op === "1.0/queryPage") {
    const table = extractQuerySourceTable(parseSyscallPayload(jsonArgs));
    if (table) {
      tracker.tables.add(table);
    } else {
      tracker.wildcard = true;
    }
    return;
  }
  if (op === "1.0/get" || op === "1.0/count") {
    const { table } = parseSyscallPayload(jsonArgs);
    if (isRuntimeString(table)) {
      tracker.tables.add(table);
    } else {
      tracker.wildcard = true;
    }
    return;
  }
  if (op === "1.0/storageGetUrl" || op === "1.0/storageGet") {
    tracker.tables.add("_storage");
  }
}

const WRITE_TABLE_OPS = new Set(["1.0/insert", "1.0/shallowMerge", "1.0/replace", "1.0/remove"]);
const SCHEDULE_OPS = new Set([
  "1.0/schedule",
  "1.0/actions/schedule",
  "1.0/cancel_job",
  "1.0/actions/cancel_job",
]);

function recordWriteSyscall(op: string, jsonArgs: string, tracker: TableTracker) {
  if (WRITE_TABLE_OPS.has(op)) {
    const { table } = parseSyscallPayload(jsonArgs);
    if (isRuntimeString(table)) {
      tracker.tables.add(table);
    } else {
      tracker.wildcard = true;
    }
    return;
  }
  if (op === "1.0/storageDelete" || op === "1.0/storageStore") {
    tracker.tables.add("_storage");
    return;
  }
  if (SCHEDULE_OPS.has(op)) {
    tracker.tables.add("_scheduled_functions");
  }
}

function recordSyscallTables(op: string, jsonArgs: string) {
  if (op === "1.0/queryStreamNext" || !(activeReadTracker || activeWriteTracker)) {
    return;
  }
  try {
    if (activeReadTracker) {
      recordReadSyscall(op, jsonArgs, activeReadTracker);
    }
    if (activeWriteTracker) {
      recordWriteSyscall(op, jsonArgs, activeWriteTracker);
    }
  } catch {
    if (activeReadTracker) {
      activeReadTracker.wildcard = true;
    }
    if (activeWriteTracker) {
      activeWriteTracker.wildcard = true;
    }
  }
}

let wrapperDepth = 0;
let baseConvex: ConvexGlobalRuntime["Convex"] | null = null;

/**
 * Stack-safe, reference-counted wrapper around `globalThis.Convex`.
 *
 * - Batches concurrent `asyncSyscall` calls in mutations/actions onto a shared `setImmediate` wave
 *   so lost updates surface just like the deployed Convex runtime, while skipping the yield on
 *   read-only queries that cannot lose updates.
 * - Captures per-table read/write sets so `connectFlowBackend` only re-runs affected subscriptions.
 * - Safe under overlapping FIFO/LIFO offices and double-release calls.
 */
export function answerDatabaseCallsTogether() {
  // SAFETY: convex-test installs globalThis.Convex before a flow starts.
  const runtime = fromAny<ConvexGlobalRuntime, typeof globalThis>(globalThis);
  if (wrapperDepth === 0) {
    const instant = runtime.Convex;
    baseConvex = instant;
    runtime.Convex = Object.create(instant, {
      asyncSyscall: {
        configurable: true,
        enumerable: true,
        value: async (op: string, args: string) => {
          recordSyscallTables(op, args);
          if (activeQueryDepth === 0) {
            await waitBatchImmediate();
          }
          return await instant.asyncSyscall(op, args);
        },
      },
      syscall: {
        configurable: true,
        enumerable: true,
        value: (op: string, args: string) => {
          recordSyscallTables(op, args);
          return instant.syscall(op, args);
        },
      },
    });
  }
  wrapperDepth += 1;
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    wrapperDepth -= 1;
    if (wrapperDepth === 0 && baseConvex) {
      runtime.Convex = baseConvex;
      baseConvex = null;
    }
  };
}

/** The deployed backend hides the cause of a failure from the browser, except for a ConvexError. */
function asTheBrowserSeesIt(cause: Error | string, kind: FlowRpcKind, name: string) {
  if (cause instanceof ConvexError) {
    return cause;
  }
  const letter = { action: "A", mutation: "M", query: "Q" }[kind];
  return new Error(`[CONVEX ${letter}(${name})] Server Error\n  Called by client`);
}

function shouldInvalidateRead(read: ReadSubscription, written: TableTracker): boolean {
  if (written.wildcard || read.readWildcard || !read.readTables) {
    return true;
  }
  for (const table of written.tables) {
    if (read.readTables.has(table)) {
      return true;
    }
  }
  return false;
}

const silentLogger = {
  error: () => undefined,
  log: () => undefined,
  logVerbose: () => undefined,
  warn: () => undefined,
};

export interface FlowRpcResult {
  convexErrorData?: JSONValue;
  error?: string;
  ok: boolean;
  value?: JSONValue;
}

/**
 * The live connection a browser has, held in memory. The real Convex functions run on the test
 * database, and only subscriptions whose read tables overlap a write are re-run.
 */
export function connectFlowBackend(backend: FlowBackendHandle) {
  const reads = new Map<string, ReadSubscription>();
  const failures: BackendFailure[] = [];
  const idleWaiters: Array<() => void> = [];
  let busy = 0;
  let line: Promise<void> = Promise.resolve();
  let queriesExecuted = 0;
  let queriesSkipped = 0;

  function notifyIdle() {
    if (busy === 0 && idleWaiters.length > 0) {
      const waiters = idleWaiters.splice(0);
      for (const wake of waiters) {
        wake();
      }
    }
  }

  async function executeBackendCall(
    kind: FlowRpcKind,
    reference: FunctionReference<FlowRpcKind>,
    args: Args,
    readTracker?: TableTracker,
    writeTracker?: TableTracker
  ): Promise<Value> {
    if (kind === "query") {
      activeQueryDepth += 1;
      queriesExecuted += 1;
    }
    const prevRead = activeReadTracker;
    const prevWrite = activeWriteTracker;
    if (readTracker) {
      activeReadTracker = readTracker;
    }
    if (writeTracker) {
      activeWriteTracker = writeTracker;
    }
    try {
      return await fromAny<Ask, unknown>(backend[kind])(reference, args);
    } catch (caught) {
      const name = getFunctionName(reference);
      const normalized = caught instanceof Error ? caught : String(caught);
      failures.push({
        message: normalized instanceof Error ? normalized.message : normalized,
        name,
      });
      throw asTheBrowserSeesIt(normalized, kind, name);
    } finally {
      activeReadTracker = prevRead;
      activeWriteTracker = prevWrite;
      if (kind === "query") {
        activeQueryDepth -= 1;
      }
    }
  }

  /** One at a time and in order: the database runs whole transactions one after another. */
  function call(
    kind: FlowRpcKind,
    reference: FunctionReference<FlowRpcKind>,
    args: Args,
    readTracker?: TableTracker,
    writeTracker?: TableTracker
  ): Promise<Value> {
    busy += 1;
    const answer = line.then(() =>
      executeBackendCall(kind, reference, args, readTracker, writeTracker)
    );
    line = answer.then(
      () => {
        busy -= 1;
        notifyIdle();
      },
      () => {
        busy -= 1;
        notifyIdle();
      }
    );
    return answer;
  }

  async function answerRead(read: ReadSubscription) {
    const before = read.error ? read.error.message : read.valueText;
    const tracker: TableTracker = { tables: new Set(), wildcard: false };
    try {
      const value = await call("query", read.reference, read.args, tracker);
      const valueText = JSON.stringify(convexToJson(value ?? null));
      Object.assign(read, {
        error: undefined,
        readTables: tracker.tables,
        readWildcard: tracker.wildcard,
        value,
        valueText,
      });
    } catch (caught) {
      const error = caught instanceof Error ? caught : new Error(String(caught));
      Object.assign(read, {
        error,
        readTables: tracker.tables,
        readWildcard: true,
        value: undefined,
        valueText: undefined,
      });
    }
    // As the live connection does: an answer that did not change draws nothing.
    if (before !== (read.error ? read.error.message : read.valueText)) {
      const listening = Array.from(read.listeners);
      for (const listener of listening) {
        listener();
      }
    }
  }

  async function write(
    kind: "action" | "mutation",
    reference: FunctionReference<FlowRpcKind>,
    args: Args
  ) {
    const writeTracker: TableTracker = { tables: new Set(), wildcard: false };
    const result = await call(kind, reference, args, undefined, writeTracker);
    const active = [...reads.values()].filter(({ listeners }) => listeners.size > 0);
    const affected = active.filter((read) => shouldInvalidateRead(read, writeTracker));
    queriesSkipped += active.length - affected.length;
    // The browser has the new rows before the caller hears that the write is done.
    await Promise.all(affected.map(answerRead));
    return result;
  }

  function createWatch(reference: FunctionReference<"query">, args: Args = {}) {
    const key = `${getFunctionName(reference)}:${JSON.stringify(convexToJson(args))}`;
    return {
      journal: () => undefined,
      localQueryResult: () => {
        const read = reads.get(key);
        if (read?.error) {
          throw read.error;
        }
        return read?.value;
      },
      onUpdate: (listener: () => void) => {
        let read = reads.get(key);
        if (!read) {
          read = {
            args,
            key,
            listeners: new Set(),
            readTables: null,
            readWildcard: true,
            reference,
          };
          reads.set(key, read);
          answerRead(read);
        }
        read.listeners.add(listener);
        return () => {
          read.listeners.delete(listener);
          // A page that is drawn again subscribes at once. One that has gone never does.
          setTimeout(() => read.listeners.size === 0 && reads.delete(key), 0);
        };
      },
    };
  }

  function watchPaginatedQuery(
    reference: FunctionReference<"query">,
    args: Args = {},
    options: PaginatedWatchOptions = { initialNumItems: 25 }
  ) {
    const listeners = new Set<() => void>();
    const pages: Value[][] = [];
    let nextCursor: string | null = null;
    let isDone = false;
    let loadingFirst = true;
    let loadingMore = false;
    let unsubscribes: Array<() => void> = [];
    let pageCounter = 0;

    function notify() {
      const listening = Array.from(listeners);
      for (const listener of listening) {
        listener();
      }
    }

    function subscribePage(cursor: string | null, numItems: number, pageIndex: number) {
      pageCounter += 1;
      const watch = createWatch(reference, {
        ...args,
        paginationOpts: {
          cursor,
          id: pageCounter,
          numItems,
        },
      });
      const sync = () => {
        const result = watch.localQueryResult();
        if (!(result && isRuntimeObject(result) && !Array.isArray(result))) {
          return;
        }
        const paginated = fromAny<PaginatedPageResult, typeof result>(result);
        pages[pageIndex] = Array.isArray(paginated.page) ? paginated.page : [];
        if (pageIndex === pages.length - 1) {
          isDone = Boolean(paginated.isDone);
          nextCursor = isRuntimeString(paginated.continueCursor) ? paginated.continueCursor : null;
        }
        loadingFirst = false;
        loadingMore = false;
        notify();
      };
      const unsub = watch.onUpdate(sync);
      unsubscribes.push(unsub);
      sync();
    }

    const loadMore = (numItems: number) => {
      if (isDone || loadingFirst || loadingMore || !nextCursor) {
        return;
      }
      loadingMore = true;
      notify();
      subscribePage(nextCursor, numItems, pages.length);
    };

    return {
      localQueryResult: () => {
        const results = pages.flat();
        let status: "CanLoadMore" | "Exhausted" | "LoadingFirstPage" | "LoadingMore" = "Exhausted";
        if (loadingFirst) {
          status = "LoadingFirstPage";
        } else if (loadingMore) {
          status = "LoadingMore";
        } else if (!isDone) {
          status = "CanLoadMore";
        }
        return { loadMore, results, status };
      },
      onUpdate: (listener: () => void) => {
        const firstSubscriber = listeners.size === 0;
        listeners.add(listener);
        if (firstSubscriber && unsubscribes.length === 0) {
          subscribePage(null, options.initialNumItems, 0);
        }
        return () => {
          listeners.delete(listener);
          if (listeners.size === 0) {
            for (const unsub of unsubscribes) {
              unsub();
            }
            unsubscribes = [];
          }
        };
      },
    };
  }

  const client = {
    action: (reference: FunctionReference<"action">, args: Args = {}) =>
      write("action", reference, args),
    clearAuth: () => undefined,
    connectionState: () => ({ hasInflightRequests: busy > 0, isWebSocketConnected: true }),
    logger: silentLogger,
    mutation: (reference: FunctionReference<"mutation">, args: Args = {}) =>
      write("mutation", reference, args),
    prewarmQuery: () => undefined,
    query: (reference: FunctionReference<"query">, args: Args = {}) =>
      call("query", reference, args),
    setAuth: (_token: () => Promise<string>, onChange: (signedIn: boolean) => void) =>
      onChange(true),
    subscribeToConnectionState: () => () => undefined,
    watchPaginatedQuery,
    watchQuery: createWatch,
  };

  /** Executes a JSON-encoded RPC call for the Tier 2 blood-browser loopback bridge. */
  async function invokeRpc(
    kind: FlowRpcKind,
    name: string,
    encodedArgs: JSONValue
  ): Promise<FlowRpcResult> {
    const reference = makeFunctionReference<FlowRpcKind>(name);
    // SAFETY: Convex client arguments serialize to JSON objects matching `Args`.
    const decodedArgs = jsonToConvex(encodedArgs) as Args;
    try {
      const value = await call(kind, reference, decodedArgs);
      return {
        ok: true,
        value: value === undefined ? undefined : convexToJson(value),
      };
    } catch (caught) {
      if (caught instanceof ConvexError) {
        return {
          convexErrorData: convexToJson(caught.data),
          ok: false,
        };
      }
      return {
        error: caught instanceof Error ? caught.message : String(caught),
        ok: false,
      };
    }
  }

  return {
    client: fromAny<ConvexReactClient, typeof client>(client),
    failures,
    idle: () => busy === 0,
    invokeRpc,
    stats: () => ({ queriesExecuted, queriesSkipped }),
    watchPaginatedQuery,
    whenIdle: () =>
      busy === 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            idleWaiters.push(resolve);
          }),
  };
}
