import { afterEach, beforeEach } from "vitest";
import { FAULT_VARIABLE } from "./plan";
import { switchOn } from "./switchOn";

declare module "vitest" {
  interface TaskMeta {
    reached?: number[];
  }
}

/** Runs inside each Convex test file: every test hands back the planted faults it met. */
const reached = switchOn(Number(process.env[FAULT_VARIABLE] ?? 0));
/** Met while the files loaded, so every test depends on it. */
let whileLoading: number[] | undefined;

beforeEach(() => {
  whileLoading ??= [...reached];
  reached.clear();
});

afterEach(({ task }) => {
  task.meta.reached = [...new Set([...(whileLoading ?? []), ...reached])];
});
