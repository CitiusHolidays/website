import { type GenericActionCtx, type GenericDataModel, getFunctionName } from "convex/server";
import type { RuntimeObject, RuntimeValue } from "../convex/lib/runtimeValues";
import type { modules as convexModules } from "../convex/test.setup";
import type { Cross, FaultKind } from "./faultHarness";

/**
 * The crossings of a Convex action, found without a word in the action: every query, mutation and
 * action it runs, everything it schedules or stores, and every `fetch`. For underEveryFault.
 */
type ActionCtx = GenericActionCtx<GenericDataModel>;
type Handler = (ctx: ActionCtx, args: RuntimeObject) => Promise<RuntimeValue>;

const READ: FaultKind[] = ["before"];
/** An action's own transaction is never sent two times. */
const WRITE: FaultKind[] = ["before", "after"];

let current: Cross | null = null;

const crossing: Cross = (step, run, faults) => (current ? current(step, run, faults) : run());

function nameOf(ref: Parameters<typeof getFunctionName>[0]) {
  try {
    return getFunctionName(ref);
  } catch {
    return "of a component";
  }
}

function crossingCtx(ctx: ActionCtx): ActionCtx {
  const { scheduler, storage } = ctx;
  return {
    ...ctx,
    runAction: (ref, ...args) =>
      crossing(`action ${nameOf(ref)}`, () => ctx.runAction(ref, ...args), WRITE),
    runMutation: (ref, ...args) =>
      crossing(`mutation ${nameOf(ref)}`, () => ctx.runMutation(ref, ...args), WRITE),
    runQuery: (ref, ...args) =>
      crossing(`query ${nameOf(ref)}`, () => ctx.runQuery(ref, ...args), READ),
    scheduler: {
      ...scheduler,
      runAfter: (delay, ref, ...args) =>
        crossing("schedule", () => scheduler.runAfter(delay, ref, ...args), WRITE),
      runAt: (time, ref, ...args) =>
        crossing("schedule", () => scheduler.runAt(time, ref, ...args), WRITE),
    },
    storage: {
      ...storage,
      store: (blob, options) => crossing("store a file", () => storage.store(blob, options), WRITE),
    },
  };
}

interface ConvexFunction {
  _handler?: Handler;
  isAction?: true;
}

const crossingAction = (action: ConvexFunction, handler: Handler) =>
  new Proxy(action, {
    get: (target, key) =>
      key === "_handler"
        ? (ctx: ActionCtx, args: RuntimeObject) => handler(crossingCtx(ctx), args)
        : Object.getOwnPropertyDescriptor(target, key)?.value,
  });

/** Call it once, at the top of a test file, before the first test database is made. */
export function letActionsCross(modules: typeof convexModules) {
  for (const [path, load] of Object.entries(modules)) {
    modules[path] = async () => {
      // SAFETY: these are the modules of convex/. What they export that is no action stays as it is.
      const loaded = (await load()) as Record<string, ConvexFunction | undefined>;
      return Object.fromEntries(
        Object.entries(loaded).map(([name, exported]) => {
          const handler = exported?.isAction && exported._handler;
          return [name, handler ? crossingAction(exported, handler) : exported];
        })
      );
    };
  }
}

/** Runs the work with every crossing of the actions in it, and every `fetch`, going through `cross`. */
export async function crossEveryStep(cross: Cross, work: () => Promise<void>) {
  const { fetch: ownFetch } = globalThis;
  current = cross;
  globalThis.fetch = Object.assign((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const { hostname, pathname } = new URL(request?.url ?? String(input));
    const method = init?.method ?? request?.method ?? "GET";
    return cross(
      `${method} ${hostname}${pathname}`,
      () => ownFetch(input, init),
      method === "GET" ? READ : undefined
    );
  }, ownFetch);
  try {
    await work();
  } finally {
    globalThis.fetch = ownFetch;
    current = null;
  }
}
