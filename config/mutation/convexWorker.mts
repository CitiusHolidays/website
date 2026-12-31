import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createVitest, type TestModule } from "vitest/node";
import {
  type ConvexReply,
  type ConvexRequest,
  FAULT_VARIABLE,
  type FaultPlan,
  PLAN_VARIABLE,
  type Reach,
} from "./plan.ts";

/**
 * One warm Vitest that runs the Convex tests again and again, each time with another planted fault
 * switched on. Starting it once is what makes this affordable.
 */
const ROOT = join(import.meta.dirname, "../..");
const plan: FaultPlan = JSON.parse(readFileSync(process.env[PLAN_VARIABLE] ?? "", "utf8"));

const vitest = await createVitest(
  "test",
  {
    config: join(ROOT, "vitest.convex.config.mts"),
    // Kept on disk, files with planted faults would come back in the next run, and in normal ones.
    fsModuleCache: false,
    maxWorkers: 1,
    reporters: [{}],
    root: ROOT,
    watch: false,
  },
  {
    plugins: [
      {
        enforce: "pre",
        name: "planted-faults",
        transform: (_code, id) => {
          const planted = plan.sources[id.split("?")[0] ?? ""];
          return planted === undefined ? undefined : { code: planted, map: null };
        },
      },
    ],
  }
);
const project = vitest.getRootProject();
project.config.setupFiles.push(fileURLToPath(import.meta.resolve("./convexSetup.ts")));

const testsOf = (modules: readonly TestModule[]) =>
  modules.flatMap((module) => [...module.children.allTests()].map((test) => ({ module, test })));

async function reach(files: readonly string[]): Promise<ConvexReply> {
  process.env[FAULT_VARIABLE] = "0";
  const specifications = files.map((file) => project.createSpecification(join(ROOT, file)));
  const { testModules } = await vitest.runTestSpecifications(specifications);
  const tests = testsOf(testModules);
  // A test that fails without any fault can't tell anything about one.
  const broken = tests.filter(({ test }) => test.result().state === "failed");
  const reaches = tests.flatMap(({ module, test }): Reach[] =>
    test.result().state === "passed"
      ? [
          {
            faults: test.meta().reached ?? [],
            file: relative(ROOT, module.moduleId),
            ms: test.diagnostic()?.duration ?? 0,
            test: test.id,
          },
        ]
      : []
  );
  const unloaded = testModules.filter((module) => module.errors().length > 0);
  return {
    broken: [
      ...broken.map(({ module, test }) => `${relative(ROOT, module.moduleId)} > ${test.fullName}`),
      ...unloaded.map((module) => relative(ROOT, module.moduleId)),
    ],
    kind: "reach",
    reaches,
  };
}

async function tryFault(
  fault: number,
  tests: readonly { file: string; test: string }[]
): Promise<ConvexReply> {
  process.env[FAULT_VARIABLE] = String(fault);
  const files = [...new Set(tests.map(({ file }) => file))];
  const specifications = files.map((file) =>
    project.createSpecification(join(ROOT, file), {
      testIds: tests.filter((one) => one.file === file).map(({ test }) => test),
    })
  );
  const { testModules } = await vitest.runTestSpecifications(specifications);
  const failed = testsOf(testModules).find(({ test }) => test.result().state === "failed");
  const unloaded = testModules.find((module) => module.errors().length > 0);
  const caughtBy = failed
    ? `${relative(ROOT, failed.module.moduleId)} > ${failed.test.fullName}`
    : (unloaded && relative(ROOT, unloaded.moduleId)) || null;
  return { caughtBy, kind: "try" };
}

const answer = (reply: ConvexReply) => process.stdout.write(`FAULTS ${JSON.stringify(reply)}\n`);

for await (const line of createInterface({ input: process.stdin })) {
  const request: ConvexRequest = JSON.parse(line);
  answer(
    request.kind === "reach"
      ? await reach(request.files)
      : await tryFault(request.fault, request.tests)
  );
}
await vitest.close();
