import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { innerEsbuild } from "../../node_modules/convex/src/bundler/debugBundle";
import { serverOnlyPlugin } from "../../node_modules/convex/src/bundler/serverOnly";
import { wasmPlugin } from "../../node_modules/convex/src/bundler/wasm";

const NODE_DIRECTIVE = /^\s*["']use node["']/;

test("Convex HTTP and reachability registries bundle in the isolate runtime", async () => {
  // Installed Convex bundler, entirely offline: no target analysis, codegen or deployment.
  const result = await innerEsbuild({
    chunksFolder: "_deps",
    dir: resolve("convex"),
    entryPoints: ["convex/http.ts", "convex/_runtimeModules.ts", "convex/_exportSurface.ts"],
    extraConditions: [],
    generateSourceMaps: false,
    logLevel: "silent",
    platform: "browser",
    plugins: [serverOnlyPlugin, wasmPlugin],
  });
  expect(result.outputFiles.length).toBeGreaterThan(0);
  expect(Object.keys(result.metafile.inputs).some((path) => path.includes("/sharp/"))).toBe(false);

  // A file for the Node runtime that got in here would fail in the live one, not in the tests.
  // notificationEmails.ts was already linked by _runtimeModules.ts; no other may join it.
  const nodeFiles = Object.keys(result.metafile.inputs).filter(
    (path) => path.startsWith("convex/") && NODE_DIRECTIVE.test(readFileSync(path, "utf8"))
  );
  expect(nodeFiles).toEqual(["convex/crm/notificationEmails.ts"]);
});
