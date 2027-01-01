import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { innerEsbuild } from "../../node_modules/convex/src/bundler/debugBundle";

/**
 * `authSync:syncMyPortalAccess` runs on every portal page load, and Convex loads all the code its
 * file reaches before it runs. One import of a CRM file once brought in `effect` (688 KB) and took
 * the call from 16 to 60 ms. A package belongs here only if signing in needs it.
 */
const SIGN_IN = "convex/authSync.ts";
const ALLOWED = new Set(["convex", "@convex-dev/aggregate"]);

const PACKAGE = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/;

/** The shortest chain of imports from the sign-in file to each package it reaches. */
async function packagePaths() {
  const { metafile } = await innerEsbuild({
    chunksFolder: "_deps",
    dir: resolve("convex"),
    entryPoints: [SIGN_IN],
    extraConditions: [],
    generateSourceMaps: false,
    logLevel: "silent",
    platform: "browser",
    plugins: [],
  });
  const found = new Map<string, string>();
  const chains = new Map([[SIGN_IN, [SIGN_IN]]]);
  // A Map also gives the entries added while it is read, so this walks the imports level by level.
  for (const [file, chain] of chains) {
    const name = PACKAGE.exec(file)?.[1];
    if (name) {
      if (!found.has(name)) {
        found.set(name, [...chain.slice(0, -1), name].join(" > "));
      }
      if (!ALLOWED.has(name)) {
        continue;
      }
    }
    for (const { external, path } of metafile.inputs[file]?.imports ?? []) {
      if (!(external || chains.has(path))) {
        chains.set(path, [...chain, path]);
      }
    }
  }
  return found;
}

test("signing in reaches no library it does not need", async () => {
  const found = await packagePaths();
  // The walk itself works: signing in cannot do without Convex.
  expect(found.has("convex")).toBe(true);
  const heavy = [...found].flatMap(([name, path]) => (ALLOWED.has(name) ? [] : [path]));
  expect(heavy, `Every portal page load now also loads: ${heavy.join("; ")}`).toEqual([]);
});
