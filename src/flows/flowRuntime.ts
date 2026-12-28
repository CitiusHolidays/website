import { createHash } from "node:crypto";
import { afterAll, test } from "vitest";
import { isRuntimeFunction } from "@/lib/runtimeValues";

export type FlowMode = "blood" | "memory";

export interface FlowFrame {
  action: string;
  dialogOpen: boolean;
  hash: string;
  screenshotBytes?: number;
  screenshotPath?: string;
  url: string;
}

export interface FlowRuntimeConfig {
  bloodBrowserBin?: string;
  mode: FlowMode;
  reuseRoot: boolean;
  screenshotDir?: string;
}

export interface RegisteredFlow {
  name: string;
  run: () => Promise<void>;
}

const runtimeConfig: FlowRuntimeConfig = {
  mode: "memory",
  reuseRoot: false,
};

let registryActive = false;
const registeredFlows: RegisteredFlow[] = [];
let recordedFrames = 0;
let recordedSteps = 0;

export function configureFlowRuntime(partial: Partial<FlowRuntimeConfig>) {
  Object.assign(runtimeConfig, partial);
}

export function getFlowRuntime(): Readonly<FlowRuntimeConfig> {
  return runtimeConfig;
}

export function activateFlowRegistry() {
  registryActive = true;
  registeredFlows.length = 0;
}

export function getRegisteredFlows(): readonly RegisteredFlow[] {
  return registeredFlows;
}

export function recordFlowMetrics(delta: { frames: number; steps: number }) {
  recordedFrames += delta.frames;
  recordedSteps += delta.steps;
}

export function consumeFlowMetrics() {
  const result = { frames: recordedFrames, steps: recordedSteps };
  recordedFrames = 0;
  recordedSteps = 0;
  return result;
}

/**
 * Registers one flow case. Under the Bun flow runner it is collected for parallel Tier 1 or
 * Tier 2 execution; under Vitest it delegates straight to `test(...)`.
 */
export function defineFlow(name: string, run: () => Promise<void>) {
  if (registryActive) {
    registeredFlows.push({ name, run });
    return;
  }
  test(name, run);
}

export function onFlowSuiteFinished(callback: () => void) {
  if (!registryActive) {
    afterAll(callback);
  }
}

interface BunHashHost {
  Bun?: { hash?: (value: string | Uint8Array) => bigint | number };
}

/** Fast deterministic hash for DOM state and screenshot frames (Bun native Wyhash with SHA-256 fallback). */
export function hashFlowContent(input: string | Uint8Array): string {
  // SAFETY: globalThis may expose Bun.hash when executed under the Bun runtime.
  const bunHash = (globalThis as BunHashHost).Bun?.hash;
  if (isRuntimeFunction(bunHash)) {
    return bunHash(input).toString(16);
  }
  return createHash("sha256").update(input).digest("hex").slice(0, 16);
}
