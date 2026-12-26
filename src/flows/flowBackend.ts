import { fromAny } from "@total-typescript/shoehorn";
import type { ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError, convexToJson, type Value } from "convex/values";

type Kind = "action" | "mutation" | "query";
type Args = Record<string, Value>;
/** convex-test types its calls by the function named, which is only known here as the page asks. */
interface Backend {
  action: unknown;
  mutation: unknown;
  query: unknown;
}
type Ask = (reference: FunctionReference<Kind>, args: Args) => Promise<Value>;

export interface BackendFailure {
  message: string;
  name: string;
}

interface Read {
  args: Args;
  error?: Error;
  key: string;
  listeners: Set<() => void>;
  reference: FunctionReference<"query">;
  value?: Value;
  valueText?: string;
}

/** The deployed backend hides the cause of a failure from the browser, except for a ConvexError. */
function asTheBrowserSeesIt(cause: unknown, kind: Kind, name: string) {
  if (cause instanceof ConvexError) {
    return cause;
  }
  const letter = { action: "A", mutation: "M", query: "Q" }[kind];
  return new Error(`[CONVEX ${letter}(${name})] Server Error\n  Called by client`);
}

/**
 * The live connection a browser has, held in memory. The real Convex functions run on the test
 * database, and every read on the page is answered again after each write.
 */
export function connectFlowBackend(backend: Backend) {
  const reads = new Map<string, Read>();
  const failures: BackendFailure[] = [];
  let busy = 0;
  let line: Promise<unknown> = Promise.resolve();

  /** One at a time and in order: the database runs whole transactions one after another. */
  function call(kind: Kind, reference: FunctionReference<Kind>, args: Args): Promise<Value> {
    busy += 1;
    const answer = line.then(async () => {
      try {
        return await fromAny<Ask, unknown>(backend[kind])(reference, args);
      } catch (cause) {
        const name = getFunctionName(reference);
        failures.push({ message: cause instanceof Error ? cause.message : String(cause), name });
        throw asTheBrowserSeesIt(cause, kind, name);
      }
    });
    line = answer.then(
      () => {
        busy -= 1;
      },
      () => {
        busy -= 1;
      }
    );
    return answer;
  }

  async function answerRead(read: Read) {
    const before = read.error ? read.error.message : read.valueText;
    try {
      const value = await call("query", read.reference, read.args);
      const valueText = JSON.stringify(convexToJson(value ?? null));
      Object.assign(read, { error: undefined, value, valueText });
    } catch (error) {
      Object.assign(read, { error, value: undefined, valueText: undefined });
    }
    // As the live connection does: an answer that did not change draws nothing.
    if (before !== (read.error ? read.error.message : read.valueText)) {
      const listening = [...read.listeners];
      for (const listener of listening) {
        listener();
      }
    }
  }

  const answerAllReads = () =>
    Promise.all([...reads.values()].filter(({ listeners }) => listeners.size > 0).map(answerRead));

  async function write(
    kind: "action" | "mutation",
    reference: FunctionReference<Kind>,
    args: Args
  ) {
    const result = await call(kind, reference, args);
    // The browser has the new rows before the caller hears that the write is done.
    await answerAllReads();
    return result;
  }

  const client = {
    action: (reference: FunctionReference<"action">, args: Args = {}) =>
      write("action", reference, args),
    clearAuth: () => undefined,
    connectionState: () => ({ hasInflightRequests: busy > 0, isWebSocketConnected: true }),
    mutation: (reference: FunctionReference<"mutation">, args: Args = {}) =>
      write("mutation", reference, args),
    prewarmQuery: () => undefined,
    query: (reference: FunctionReference<"query">, args: Args = {}) =>
      call("query", reference, args),
    setAuth: (_token: () => Promise<string>, onChange: (signedIn: boolean) => void) =>
      onChange(true),
    subscribeToConnectionState: () => () => undefined,
    watchQuery: (reference: FunctionReference<"query">, args: Args = {}) => {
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
            read = { args, key, listeners: new Set(), reference };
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
    },
  };

  return {
    client: fromAny<ConvexReactClient, unknown>(client),
    failures,
    idle: () => busy === 0,
  };
}

interface ConvexGlobal {
  Convex: { asyncSyscall: (op: string, args: string) => Promise<string> };
}

/**
 * The deployed runtime answers all the database calls that are waiting together, so parallel
 * work runs in step. The test database answers each one at once, which hides lost updates.
 */
export function answerDatabaseCallsTogether() {
  // SAFETY: convex-test installs this runtime object before a flow starts.
  const runtime = fromAny<ConvexGlobal, unknown>(globalThis);
  const instant = runtime.Convex;
  runtime.Convex = Object.create(instant, {
    asyncSyscall: {
      value: async (op: string, args: string) => {
        await new Promise((resolve) => setImmediate(resolve));
        return await instant.asyncSyscall(op, args);
      },
    },
  });
  return () => {
    runtime.Convex = instant;
  };
}
