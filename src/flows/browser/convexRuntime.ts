import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { join } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import type { convexTest } from "convex-test";
import { isRuntimeFunction, isRuntimeObject } from "@/lib/runtimeValues";
import type { Anything, AnythingByName } from "./anything";

/**
 * A flow runs convex/ in Bun, which has everything Node has. The Convex runtime does not: there a
 * function without "use node" that says `Buffer.from(...)` fails for every person. So while such a
 * function runs, the names that Convex lacks are gone here too, for whatever it calls as well.
 *
 * These are all the names it has, as a local backend of the version in config/e2e/signed-in/backend.ts
 * answered inside a query, a mutation, an action and an HTTP action. In a query or mutation
 * convex-test itself refuses `fetch`, `setTimeout` and `setInterval`, as Convex does.
 */
const CONVEX_HAS = new Set(
  [
    "AbortController AbortSignal AggregateError Array ArrayBuffer AsyncDisposableStack AsyncLocalStorage",
    "AsyncResource Atomics BigInt BigInt64Array BigUint64Array Blob Boolean ByteLengthQueuingStrategy Convex",
    "CountQueuingStrategy Crypto CryptoKey DOMException DataView Date DisposableStack Error EvalError Event",
    "EventTarget File FinalizationRegistry Float16Array Float32Array Float64Array FormData Function Headers",
    "Infinity Int16Array Int32Array Int8Array Intl Iterator JSON Map Math NaN Number Object Performance",
    "PerformanceEntry PerformanceMark PerformanceMeasure Promise Proxy RangeError ReadableByteStreamController",
    "ReadableStream ReadableStreamBYOBReader ReadableStreamBYOBRequest ReadableStreamDefaultController",
    "ReadableStreamDefaultReader ReferenceError Reflect RegExp Request Response Set SharedArrayBuffer String",
    "SubtleCrypto SuppressedError Symbol SyntaxError Temporal TextDecoder TextDecoderStream TextEncoder",
    "TextEncoderStream TransformStream TransformStreamDefaultController TypeError URIError URL URLSearchParams",
    "Uint16Array Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakRef WeakSet WebAssembly WritableStream",
    "WritableStreamDefaultController WritableStreamDefaultWriter addEventListener atob btoa clearInterval",
    "clearTimeout console crypto decodeURI decodeURIComponent dispatchEvent encodeURI encodeURIComponent escape",
    "eval fetch globalThis isFinite isNaN parseFloat parseInt performance process removeEventListener self",
    "setInterval setTimeout structuredClone undefined unescape",
  ].flatMap((names) => names.split(" "))
);

const running = new AsyncLocalStorage<"convex" | "node">();
const isInConvexRuntime = () => running.getStore() === "convex";

/** Of `process`, Convex has only this. */
const CONVEX_PROCESS = {
  get env() {
    return process_.env;
  },
};
const process_ = globalThis.process;

const refuseText = () => {
  throw new EvalError("Code generation from strings disallowed for this context");
};
/** What Convex has under a name in another form. */
const INSTEAD = new Map<string, Anything>([
  ["Function", new Proxy(Function, { apply: refuseText, construct: refuseText })],
  ["eval", refuseText],
  ["process", CONVEX_PROCESS],
]);

/** Called once every name a page needs is in place. */
export function hideWhatConvexLacks() {
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    const given = Object.getOwnPropertyDescriptor(globalThis, name);
    if (!given?.configurable || (CONVEX_HAS.has(name) && !INSTEAD.has(name))) {
      continue;
    }
    const instead = INSTEAD.get(name);
    let { value } = given;
    Object.defineProperty(globalThis, name, {
      configurable: true,
      enumerable: given.enumerable ?? false,
      get: () => {
        if (isInConvexRuntime()) {
          return instead;
        }
        return given.get ? given.get.call(globalThis) : value;
      },
      set: (next) => {
        if (given.set) {
          given.set.call(globalThis, next);
        } else {
          value = next;
        }
      },
    });
  }
}

/**
 * `require` as Convex's bundler leaves it: a package is built in, and Node's own modules are not there.
 * Called by the files that `modulesThatRequire` rewrites.
 * @public
 */
export function requireIn(file: string): NodeJS.Require {
  const real = createRequire(file);
  return new Proxy(real, {
    apply: (_target, _self, [name]: [string]) => {
      if (isInConvexRuntime() && isBuiltin(name)) {
        throw new Error(`Dynamic require of "${name}" is not supported`);
      }
      return real(name);
    },
  });
}

const REQUIRES = /\brequire\(/;
const CONVEX_SOURCE = /\.[jt]s$/;
const NOT_DEPLOYED = /\.(?:test|integration|d)\.|test\.setup/;

/** The files in convex/ that call `require`, each with the one above in its place. */
export function modulesThatRequire(root: string) {
  const folder = join(root, "convex");
  const found = new Map<string, string>();
  for (const entry of readdirSync(folder, { encoding: "utf8", recursive: true })) {
    if (!CONVEX_SOURCE.test(entry) || NOT_DEPLOYED.test(entry) || entry.includes("_generated")) {
      continue;
    }
    const path = join(folder, entry);
    const source = readFileSync(path, "utf8");
    if (REQUIRES.test(source)) {
      const held = `import { requireIn as __requireIn } from ${JSON.stringify(import.meta.filename)};`;
      found.set(path, `${source}\n${held}\nvar require = __requireIn(${JSON.stringify(path)});\n`);
    }
  }
  return found;
}

/** By which a function is called: convex-test takes the handler itself. */
const ENTRANCES = [
  "_handler",
  "invokeAction",
  "invokeHttpAction",
  "invokeMutation",
  "invokeQuery",
] as const;
const USES_NODE = /^\s*(?:\/\/.*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use node["']/;

const marked = new WeakSet<object>();
function runIn(runtime: "convex" | "node", callable: AnythingByName) {
  if (marked.has(callable)) {
    return;
  }
  marked.add(callable);
  for (const name of ENTRANCES) {
    const invoke = callable[name];
    if (isRuntimeFunction(invoke)) {
      callable[name] = (...args: Parameters<typeof invoke>) =>
        running.run(runtime, () => invoke.apply(callable, args));
    }
  }
}

/** An HTTP router holds functions that no module exports. */
function functionsIn(module: AnythingByName): AnythingByName[] {
  return Object.values(module).flatMap((part) => {
    if (!(isRuntimeFunction(part) || isRuntimeObject(part))) {
      return [];
    }
    const callable = fromAny<AnythingByName, object>(part);
    const { getRoutes } = callable;
    const routes = isRuntimeFunction(getRoutes)
      ? fromAny<() => Route[], unknown>(getRoutes).call(part)
      : [];
    return [callable, ...routes.map(([, , handler]) => handler)];
  });
}
type Route = [path: string, method: string, handler: AnythingByName];

type Modules = NonNullable<Parameters<typeof convexTest>[0]["modules"]>;

/** The functions of these modules, each in the runtime its file asks for. */
export function inTheirRuntime(modules: Modules, folder: string): Modules {
  return Object.fromEntries(
    Object.entries(modules).map(([path, load]) => [
      path,
      async () => {
        const module = fromAny<AnythingByName, unknown>(await load());
        const source = readFileSync(join(folder, path), "utf8");
        for (const callable of functionsIn(module)) {
          runIn(USES_NODE.test(source) ? "node" : "convex", callable);
        }
        return module;
      },
    ])
  );
}
