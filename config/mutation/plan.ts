import type { PlantedFault } from "./plantFaults";

/** What the parts of the run tell each other. The two test runners live in processes of their own. */
export interface FaultPlan {
  /** Absolute path of a changed file to its text with every fault planted in it. */
  sources: Record<string, string>;
}

export interface Fault extends PlantedFault {
  file: string;
  text: string;
}

/** A test, or for Bun a whole test file, that ran a planted line. */
export interface Reach {
  faults: number[];
  file: string;
  ms: number;
  /** Vitest's id of the test; absent for Bun, which runs whole files. */
  test?: string;
}

/** One line each way between the run and its Vitest process. */
export type ConvexRequest =
  | { files: string[]; kind: "reach" }
  | { fault: number; kind: "try"; tests: { file: string; test: string }[] };
export type ConvexReply =
  | { broken: string[]; kind: "reach"; reaches: Reach[] }
  | { caughtBy: string | null; kind: "try" };

export const PLAN_VARIABLE = "CITIUS_FAULT_PLAN";
export const FAULT_VARIABLE = "CITIUS_FAULT";
export const REACH_VARIABLE = "CITIUS_FAULT_REACH";
