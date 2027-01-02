import { AsyncLocalStorage } from "node:async_hooks";
import { fromAny } from "@total-typescript/shoehorn";
import type { ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName, makeFunctionReference } from "convex/server";
import { ConvexError, convexToJson, type JSONValue, jsonToConvex, type Value } from "convex/values";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { createPaginatedWatch } from "./flowPaginatedWatch";
import { coming, heldBack, tellBackendApart } from "./pageClock";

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

interface ConvexGlobalRuntime {
  Convex: {
    asyncSyscall: (op: string, args: string) => Promise<string>;
    jsSyscall: (op: string, args: { blob?: Blob }) => Promise<Blob | string | null>;
    syscall: (op: string, args: string) => string;
  };
}

interface BackendCallContext {
  kind: FlowRpcKind;
  readTracker: TableTracker | null;
  writeTracker: TableTracker | null;
}

// One async context per backend call so concurrent connections never clobber each other's trackers.
const backendCallContext = new AsyncLocalStorage<BackendCallContext>();
tellBackendApart(isInBackendCall);

/** Whether the code that asks runs inside a backend function, a scheduled one too, and not in a page. */
export function isInBackendCall() {
  if (backendCallContext.getStore()) {
    return true;
  }
  try {
    // convex-test answers this only inside one of its functions.
    return baseConvex?.syscall !== undefined;
  } catch {
    return false;
  }
}

// Held here, because a Convex function has no such name while it runs.
const nextTurn = globalThis.setImmediate;

// Shared single-setImmediate batch queue coalesces concurrent asyncSyscall waves into one turn.
let batchWaiters: Array<() => void> = [];
let batchScheduled = false;

function waitBatchImmediate(): Promise<void> {
  return new Promise((resolve) => {
    batchWaiters.push(resolve);
    if (!batchScheduled) {
      batchScheduled = true;
      nextTurn(() => {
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

function recordSyscallTables(
  op: string,
  jsonArgs: string,
  context: BackendCallContext | undefined
) {
  const readTracker = context?.readTracker ?? null;
  const writeTracker = context?.writeTracker ?? null;
  if (op === "1.0/queryStreamNext" || !(readTracker || writeTracker)) {
    return;
  }
  try {
    if (readTracker) {
      recordReadSyscall(op, jsonArgs, readTracker);
    }
    if (writeTracker) {
      recordWriteSyscall(op, jsonArgs, writeTracker);
    }
  } catch {
    if (readTracker) {
      readTracker.wildcard = true;
    }
    if (writeTracker) {
      writeTracker.wildcard = true;
    }
  }
}

/** What functions wrote that no page called, such as one that a save scheduled. */
let scheduledWrites: TableTracker = { tables: new Set(), wildcard: false };
const SCHEDULED: BackendCallContext = {
  kind: "mutation",
  readTracker: null,
  get writeTracker() {
    return scheduledWrites;
  },
};

let scheduledWait = 0;
/** How long a scheduled function takes to start, so that a page can show that it is still waiting. */
export function setScheduledWait(ms: number) {
  scheduledWait = ms;
}

function startsAfter(op: string, args: string) {
  if (scheduledWait === 0 || (op !== "1.0/schedule" && op !== "1.0/actions/schedule")) {
    return args;
  }
  const { ts, ...rest } = parseSyscallPayload(args);
  return JSON.stringify({ ...rest, ts: Number(ts) + scheduledWait / 1000 });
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
          const context = backendCallContext.getStore();
          recordSyscallTables(op, args, context ?? SCHEDULED);
          if (context?.kind !== "query") {
            await waitBatchImmediate();
          }
          return await instant.asyncSyscall(op, startsAfter(op, args));
        },
      },
      jsSyscall: {
        configurable: true,
        enumerable: true,
        value: async (op: string, args: { blob?: Blob }) => {
          const { blob } = args;
          // Storage keeps a copy. A file on disk can be gone by the time somebody reads it.
          const kept =
            op === "storage/storeBlob" && blob
              ? { ...args, blob: new Blob([await blob.arrayBuffer()], { type: blob.type }) }
              : args;
          return await instant.jsSyscall(op, kept);
        },
      },
      syscall: {
        configurable: true,
        enumerable: true,
        value: (op: string, args: string) => {
          recordSyscallTables(op, args, backendCallContext.getStore() ?? SCHEDULED);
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

/** Without `answerDatabaseCallsTogether` nobody notes the tables, so everything counts as touched. */
const newTracker = (): TableTracker => ({ tables: new Set(), wildcard: wrapperDepth === 0 });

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

function sentArgs(args: Args): Args {
  // SAFETY: Convex client arguments serialize to JSON objects matching `Args`.
  return jsonToConvex(convexToJson(args)) as Args;
}

const silentLogger = {
  error: () => undefined,
  log: () => undefined,
  logVerbose: () => undefined,
  warn: () => undefined,
};

/** The live connections to one database: what one person saves, the others see. */
export class FlowConnections {
  private readonly refreshers = new Set<(written: TableTracker) => Promise<void>>();

  add(refresh: (written: TableTracker) => Promise<void>) {
    this.refreshers.add(refresh);
    return () => {
      this.refreshers.delete(refresh);
    };
  }
  async refresh(written: TableTracker) {
    await Promise.all([...this.refreshers].map((refresh) => refresh(written)));
  }
  /** Tells every page about what scheduled functions have written since the last call. */
  async refreshScheduled() {
    const written = scheduledWrites;
    if (written.tables.size > 0 || written.wildcard) {
      scheduledWrites = { tables: new Set(), wildcard: false };
      await this.refresh(written);
    }
  }
}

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
export function connectFlowBackend(
  backend: FlowBackendHandle,
  /** Hears each refusal as the browser's own client would log it. */
  {
    connections = new FlowConnections(),
    onFailure,
    saveTakes = 0,
  }: {
    connections?: FlowConnections;
    onFailure?: (line: string) => void;
    saveTakes?: number;
  } = {}
) {
  let isClosed = false;
  /** A page that is gone hears no answer, and nothing it still does reaches the backend. */
  const never = new Promise<never>(() => undefined);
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
      queriesExecuted += 1;
    }
    const context: BackendCallContext = {
      kind,
      readTracker: readTracker ?? null,
      writeTracker: writeTracker ?? null,
    };
    return await backendCallContext.run(context, async () => {
      try {
        return await fromAny<Ask, unknown>(backend[kind])(reference, args);
      } catch (caught) {
        const name = getFunctionName(reference);
        const normalized = caught instanceof Error ? caught : String(caught);
        failures.push({
          message: normalized instanceof Error ? normalized.message : normalized,
          name,
        });
        const seen = asTheBrowserSeesIt(normalized, kind, name);
        const letter = { action: "A", mutation: "M", query: "Q" }[kind];
        onFailure?.(
          `[CONVEX ${letter}(${name})] ${seen instanceof ConvexError ? `ConvexError ${JSON.stringify(seen.data)}` : "Server Error"}`
        );
        throw seen;
      }
    });
  }

  /** One at a time and in order: the database runs whole transactions one after another. */
  function call(
    kind: FlowRpcKind,
    reference: FunctionReference<FlowRpcKind>,
    args: Args,
    readTracker?: TableTracker,
    writeTracker?: TableTracker
  ): Promise<Value> {
    if (isClosed) {
      return never;
    }
    busy += 1;
    // As it crosses the wire: a field that is undefined is not sent.
    const sent = sentArgs(args);
    const answer = line.then(() =>
      executeBackendCall(kind, reference, sent, readTracker, writeTracker)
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
    // A save is held back in `write`, once the page has its rows.
    return coming(kind === "query" ? heldBack(answer) : answer, getFunctionName(reference));
  }

  async function answerRead(read: ReadSubscription) {
    const before = read.error ? read.error.message : read.valueText;
    const tracker = newTracker();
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
    if (saveTakes > 0) {
      await new Promise((resolve) => setTimeout(resolve, saveTakes));
    }
    const writeTracker = newTracker();
    const result = await call(kind, reference, args, undefined, writeTracker);
    // The browser has the new rows before the caller hears that the write is done.
    await connections.refresh(writeTracker);
    return await coming(heldBack(Promise.resolve(result)), "the answer to a save");
  }

  /** What was written while this page was behind another one. Null while it is in front. */
  let missed: TableTracker | null = null;

  async function refreshReads(written: TableTracker) {
    if (missed) {
      missed.wildcard ||= written.wildcard;
      for (const table of written.tables) {
        missed.tables.add(table);
      }
      return;
    }
    const active = [...reads.values()].filter(({ listeners }) => listeners.size > 0);
    const affected = active.filter((read) => shouldInvalidateRead(read, written));
    queriesSkipped += active.length - affected.length;
    await Promise.all(affected.map(answerRead));
  }
  const leave = connections.add(refreshReads);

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
        const asked = read;
        asked.listeners.add(listener);
        return () => {
          asked.listeners.delete(listener);
          // A page that is drawn again subscribes at once. One that has gone never does. By then the same
          // question can have been asked anew, and that read stays.
          setTimeout(() => {
            if (asked.listeners.size === 0 && reads.get(key) === asked) {
              reads.delete(key);
            }
          }, 0);
        };
      },
    };
  }

  function watchPaginatedQuery(
    reference: FunctionReference<"query">,
    args: Args = {},
    options: { initialNumItems: number } = { initialNumItems: 25 }
  ) {
    return createPaginatedWatch(createWatch, reference, args, options);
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
    /** The page has gone: a full load, or a closed tab. */
    close: () => {
      isClosed = true;
      leave();
    },
    failures,
    idle: () => busy === 0,
    invokeRpc,
    /** The page goes behind another one, and hears of nothing until it is back. */
    pause: () => {
      missed ??= { tables: new Set(), wildcard: false };
    },
    resume: async () => {
      const written = missed;
      missed = null;
      if (written) {
        await refreshReads(written);
      }
    },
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
