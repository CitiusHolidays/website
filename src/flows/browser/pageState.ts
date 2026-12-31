import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import type { Anything, AnythingByName } from "./anything";

/**
 * A browser runs the app's modules anew for each page load and each tab. A flow loads them once, so
 * what they remember at their top level is put back as it was for each load, and kept apart for each
 * tab: every top-level `let`, and every top-level Map and Set that starts empty.
 */
type ModuleValues = AnythingByName;
interface Remembered {
  read: () => ModuleValues;
  write: (values: ModuleValues) => void;
}
interface Module extends Remembered {
  first: ModuleValues;
}
export type PageState = Map<Module, ModuleValues>;

const modules: Module[] = [];
const LET = /^(?:export )?let ([\w$]+)/gm;
const HOLDER = /^(?:export )?const ([\w$]+)(?::[^=]+)? = new (?:Map|Set)(?:<.*>)?\(\);/gm;
const SOURCE = /\.[jt]sx?$/;
const NOT_SHIPPED =
  /\.(?:test|integration|d)\.|[tT]est(?:Dom|Harness|Page|Waits|Data)|\.flow\.|\/flows\//;

const copyOf = (value: Anything) => {
  if (value instanceof Map) {
    return new Map(value);
  }
  return value instanceof Set ? new Set(value) : value;
};
const copiesOf = (values: ModuleValues) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, copyOf(value)]));

/**
 * Called by each rewritten module at the end of its own code.
 * @public
 */
export function rememberModule({ read, write }: Remembered) {
  modules.push({ first: copiesOf(read()), read, write });
}

function restore(module: Module, values: ModuleValues) {
  const now = module.read();
  for (const [name, value] of Object.entries(values)) {
    const holder = now[name];
    // A Map or Set stays the same object, because the module's own functions hold on to it.
    if (holder instanceof Map && value instanceof Map) {
      holder.clear();
      for (const [key, each] of value) {
        holder.set(key, each);
      }
    } else if (holder instanceof Set && value instanceof Set) {
      holder.clear();
      for (const each of value) {
        holder.add(each);
      }
    }
  }
  module.write(values);
}

export const readPageState = (): PageState =>
  new Map(modules.map((module) => [module, copiesOf(module.read())]));

/** Puts a tab's own state back. Without one, the page starts as if its code had just loaded. */
export function writePageState(state?: PageState) {
  for (const module of modules) {
    restore(module, copiesOf(state?.get(module) ?? module.first));
  }
}

const namesIn = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].flatMap(([, name]) => name ?? []);

function rewritten(source: string) {
  const lets = namesIn(source, LET);
  const holders = namesIn(source, HOLDER);
  if (lets.length + holders.length === 0) {
    return null;
  }
  const write = lets.map(
    (name) => `if (${JSON.stringify(name)} in v) ${name} = v[${JSON.stringify(name)}];`
  );
  return `${source}
import { rememberModule as __remember } from ${JSON.stringify(import.meta.filename)};
__remember({ read: () => ({ ${[...lets, ...holders].join(", ")} }), write: (v) => { ${write.join(" ")} } });
`;
}

/** The app's modules that remember something, with the code that lets a flow read and set it. */
export function modulesThatRemember(root: string) {
  const found = new Map<string, { contents: string; loader: "jsx" | "ts" | "tsx" }>();
  const loaders = { ".js": "jsx", ".jsx": "jsx", ".ts": "ts", ".tsx": "tsx" } as const;
  const visit = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        visit(path);
      } else if (SOURCE.test(entry.name) && !NOT_SHIPPED.test(path)) {
        const contents = rewritten(readFileSync(path, "utf8"));
        if (contents) {
          found.set(path, {
            contents,
            loader: loaders[fromAny<keyof typeof loaders, string>(extname(path))],
          });
        }
      }
    }
  };
  for (const folder of ["components", "lib"]) {
    visit(join(root, "src", folder));
  }
  return found;
}
