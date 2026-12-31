import { afterAll } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { plugin } from "bun";
import { FAULT_VARIABLE, type FaultPlan, PLAN_VARIABLE, REACH_VARIABLE } from "./plan";
import { switchOn } from "./switchOn";

/** Loaded before a Bun test file: hands it the changed files with their planted faults. */
const plan: FaultPlan = JSON.parse(readFileSync(process.env[PLAN_VARIABLE] ?? "", "utf8"));
const reached = switchOn(Number(process.env[FAULT_VARIABLE] ?? 0));
const sources = new Map(Object.entries(plan.sources));
const escaped = [...sources.keys()].map((path) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

plugin({
  name: "planted-faults",
  setup(build) {
    build.onLoad({ filter: new RegExp(`^(?:${escaped.join("|")})$`) }, ({ path }) => ({
      contents: sources.get(path) ?? readFileSync(path, "utf8"),
      loader: path.endsWith("ts") ? "ts" : "tsx",
    }));
  },
});

const reachFile = process.env[REACH_VARIABLE];
if (reachFile) {
  afterAll(() => {
    writeFileSync(reachFile, JSON.stringify([...reached]));
  });
}
