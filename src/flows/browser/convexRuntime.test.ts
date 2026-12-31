import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChild } from "../../../test-helpers/runChild";

const ROOT = join(import.meta.dir, "../../..");
mkdirSync(join(ROOT, ".scratch"), { recursive: true });
const folder = mkdtempSync(join(ROOT, ".scratch/convex-runtime-"));
afterAll(() => rmSync(folder, { force: true, recursive: true }));

/** What `body` gives inside a function that convex-test runs, in a process of its own. */
async function answerIn(file: "asks for node" | "plain", body: string) {
  const one = join(folder, "one.ts");
  // A "use node" file holds actions only.
  writeFileSync(
    one,
    `${file === "plain" ? "" : '// Reads files.\n"use node";\n'}
import { requireIn } from ${JSON.stringify(join(import.meta.dir, "convexRuntime.ts"))};
import { actionGeneric } from "convex/server";
const require = requireIn(import.meta.path);
export const ask = actionGeneric({ args: {}, handler: async () => { await Promise.resolve(); return String(${body}); } });`
  );
  const script = join(folder, "run.ts");
  writeFileSync(
    script,
    `import { hideWhatConvexLacks, inTheirRuntime } from ${JSON.stringify(join(import.meta.dir, "convexRuntime.ts"))};
hideWhatConvexLacks();
const { convexTest } = await import("convex-test");
const { makeFunctionReference } = await import("convex/server");
const modules = inTheirRuntime({ "one.ts": () => import(${JSON.stringify(one)}), "_generated/api.ts": async () => ({}) }, ${JSON.stringify(folder)});
const answer = await convexTest({ modules }).action(makeFunctionReference("one:ask"), {}).catch((error) => "refused: " + error.name);
console.log(JSON.stringify([answer, typeof Buffer]));`
  );
  writeFileSync(join(folder, "tsconfig.json"), "{}");
  const { stderr, stdout } = await runChild("bun", [script], { cwd: ROOT, env: process.env });
  if (!stdout) {
    throw new Error(stderr);
  }
  return JSON.parse(stdout);
}

describe("What a Convex function finds in a flow", () => {
  const LACKING = [
    ["Buffer.from('a').length", "refused: TypeError", "1"],
    ["typeof Buffer", "undefined", "function"],
    ["process.cwd().length > 0", "refused: TypeError", "true"],
    ["typeof process.env", "object", "object"],
    ["typeof setImmediate", "undefined", "function"],
    ["typeof queueMicrotask", "undefined", "function"],
    ["typeof require('fs').readFileSync", "refused: Error", "function"],
    ["typeof require('convex/values').v", "object", "object"],
    ["new Function('return 1')()", "refused: EvalError", "1"],
    ["(() => {}) instanceof Function", "true", "true"],
  ] as const;
  for (const [body, plain, node] of LACKING) {
    test(`${body} is ${plain}, and ${node} under "use node"`, async () => {
      expect(await answerIn("plain", body)).toEqual([plain, "function"]);
      expect(await answerIn("asks for node", body)).toEqual([node, "function"]);
    });
  }
});
