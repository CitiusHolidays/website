import { installHappyDom } from "../src/flows/browserGaps";
import {
  activateFlowRegistry,
  configureFlowRuntime,
  consumeFlowMetrics,
  getRegisteredFlows,
} from "../src/flows/flowRuntime";

export const FLOW_WORKER_ENTRY = import.meta.filename;

interface WorkerInitMessage {
  files: string[];
  type: "init";
}

interface WorkerRunMessage {
  flowIndex: number;
  jobId: number;
  type: "run";
}

interface WorkerShutdownMessage {
  type: "shutdown";
}

type WorkerInboundMessage = WorkerInitMessage | WorkerRunMessage | WorkerShutdownMessage;

function sendToCoordinator(payload: Record<string, boolean | number | string | string[]>) {
  process.send?.(payload);
}

async function initializeFlows(files: string[]): Promise<{ error?: string; flowNames?: string[] }> {
  try {
    for (const file of files) {
      // biome-ignore lint/performance/noAwaitInLoops: Flow modules register cases in deterministic order.
      await import(file);
    }
    return { flowNames: getRegisteredFlows().map(({ name }) => name) };
  } catch (caught) {
    return { error: caught instanceof Error ? caught.message : String(caught) };
  }
}

async function executeFlowJob(message: WorkerRunMessage) {
  const target = getRegisteredFlows()[message.flowIndex];
  if (!target) {
    sendToCoordinator({
      error: `Unknown flow index ${message.flowIndex}`,
      frames: 0,
      jobId: message.jobId,
      ms: 0,
      name: `#${message.flowIndex}`,
      ok: false,
      steps: 0,
      type: "result",
    });
    return;
  }
  consumeFlowMetrics();
  const t0 = performance.now();
  try {
    await target.run();
    const metrics = consumeFlowMetrics();
    sendToCoordinator({
      frames: metrics.frames,
      jobId: message.jobId,
      ms: Math.round(performance.now() - t0),
      name: target.name,
      ok: true,
      steps: metrics.steps,
      type: "result",
    });
  } catch (caught) {
    const metrics = consumeFlowMetrics();
    sendToCoordinator({
      error: caught instanceof Error ? caught.message : String(caught),
      frames: metrics.frames,
      jobId: message.jobId,
      ms: Math.round(performance.now() - t0),
      name: target.name,
      ok: false,
      steps: metrics.steps,
      type: "result",
    });
  }
}

function startFlowWorker() {
  installHappyDom();
  configureFlowRuntime({ mode: "memory", reuseRoot: true });
  activateFlowRegistry();

  let initialized = false;

  process.on("message", async (message: WorkerInboundMessage) => {
    if (message.type === "shutdown") {
      process.exit(0);
    }
    if (message.type === "init") {
      if (!initialized) {
        initialized = true;
        const { error } = await initializeFlows(message.files);
        if (error) {
          sendToCoordinator({ error, type: "init-error" });
          return;
        }
      }
      sendToCoordinator({
        flowNames: getRegisteredFlows().map(({ name }) => name),
        type: "ready",
      });
      return;
    }
    if (message.type === "run") {
      await executeFlowJob(message);
    }
  });

  sendToCoordinator({ type: "booted" });
}

if (import.meta.main) {
  startFlowWorker();
}
