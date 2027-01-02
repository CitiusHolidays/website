import { knowLastAnswers } from "../convex/everyFunction/moment.fixture";
import { realNow } from "../src/flows/browser/clock";
import { installHappyDom } from "../src/flows/browserGaps";
import {
  activateFlowRegistry,
  configureFlowRuntime,
  consumeFlowMetrics,
  getRegisteredFlows,
} from "../src/flows/flowRuntime";
import { answerLate, endOfWalk, installPageClock, settle } from "../src/flows/pageClock";

export const FLOW_WORKER_ENTRY = import.meta.filename;

interface WorkerInitMessage {
  files: string[];
  isSlow: boolean;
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
  const t0 = realNow();
  let error: string | undefined;
  try {
    await target.run();
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  // Before the runner hears of it: the next walk would begin while the last page of this one goes on.
  const left = await endOfWalk();
  if (left.length > 0) {
    error ??= `Its page has gone and still listens on the window, for the next walk: ${left.join("; ")}`;
  }
  const { frames, steps } = consumeFlowMetrics();
  const result = {
    frames,
    jobId: message.jobId,
    ms: Math.round(realNow() - t0),
    name: target.name,
    ok: error === undefined,
    steps,
    type: "result",
  };
  sendToCoordinator(error === undefined ? result : { ...result, error });
}

function startFlowWorker() {
  installHappyDom();
  installPageClock();
  knowLastAnswers(() => settle());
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
        if (message.isSlow) {
          answerLate();
        }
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
