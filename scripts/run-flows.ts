import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { formatCliHelp, parseCliArguments } from "../config/commands/cli";
import { stepAside, waitForTurn, workersFor, writesRecords } from "../config/test/run-share";
import { turnInput } from "../config/test/turn";
import { closeBloodBrowserHost } from "../src/flows/flowBloodBrowser";
import {
  activateFlowRegistry,
  configureFlowRuntime,
  consumeFlowMetrics,
  getRegisteredFlows,
} from "../src/flows/flowRuntime";
import { isRuntimeBoolean, isRuntimeNumber, isRuntimeString } from "../src/lib/runtimeValues";
import { FLOW_WORKER_ENTRY } from "./flow-worker";

const ROOT = resolve(import.meta.dir, "..");
const FLOWS_DIR = resolve(ROOT, "src/flows");

const FLOW_CLI = {
  command: "bun run test:flows --",
  description:
    "Run Staff flows on the real React screens + in-memory Convex functions. Defaults to Tier 1 (warm multi-worker Bun pool + happy-dom); pass --browser (or FLOW_BROWSER=blood) for Tier 2 blood-browser with real layout and PNG screenshots.",
  options: [
    {
      description: "Path to the blood-browser binary (overrides BLOOD_BROWSER_BIN and PATH)",
      name: "blood-browser-bin",
      type: "string" as const,
    },
    {
      description: "Run in Tier 2 blood-browser mode (real layout + PNG screenshots)",
      name: "browser",
      type: "boolean" as const,
    },
    {
      description: "Run only flows whose name includes this substring",
      name: "filter",
      type: "string" as const,
    },
    {
      description: "Emit JSON summary output",
      name: "json",
      type: "boolean" as const,
    },
    {
      description: "Total flow executions to run (cycles through matching flows for stress runs)",
      name: "repeat",
      type: "string" as const,
    },
    {
      description: "Directory to save Tier 2 PNG screenshots",
      name: "screenshots-dir",
      type: "string" as const,
    },
    {
      description: "Hold every answer and all late code back, as a busy computer does (Tier 1)",
      name: "slow",
      type: "boolean" as const,
    },
    {
      description: "Worker process count for Tier 1 (defaults to min(8, flows, CPUs))",
      name: "workers",
      type: "string" as const,
    },
  ],
};

type WorkerProc = ReturnType<typeof globalThis.Bun.spawn>;

interface WorkerInbound {
  error?: string;
  flowNames?: string[];
  frames?: number;
  jobId?: number;
  ms?: number;
  name?: string;
  ok?: boolean;
  steps?: number;
  type: "booted" | "init-error" | "ready" | "result";
}

interface FlowJob {
  flowIndex: number;
  jobId: number;
  name: string;
}

interface FlowRunSummary {
  errors: string[];
  failed: number;
  flowsPerSec: number;
  framesPerSec: number;
  mode: "blood" | "memory";
  passed: number;
  screenshotDir?: string;
  stepsPerSec: number;
  totalFlows: number;
  totalFrames: number;
  totalSteps: number;
  wallMs: number;
  workers: number;
}

function discoverFlowFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...discoverFlowFiles(full));
    } else if (entry.name.endsWith(".flow.tsx") || entry.name.endsWith(".flow.ts")) {
      found.push(full);
    }
  }
  return found.sort((left, right) => left.localeCompare(right));
}

/**
 * The walks that can be drawn in another browser: those that open their pages with `openOffice`. The
 * others read the screen in this process, where that browser leaves no `window`.
 */
export const drawnFlowFiles = (directory = FLOWS_DIR) =>
  discoverFlowFiles(directory).filter((file) =>
    readFileSync(file, "utf8").includes('from "./flowOffice"')
  );

function parsePositiveInt(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) {
    throw new Error(`Expected a positive integer for --${label}, received "${raw}".`);
  }
  return value;
}

function buildJobs(
  flowNames: readonly string[],
  filter: string | undefined,
  repeat: number | undefined
): FlowJob[] {
  const matching: Array<{ flowIndex: number; name: string }> = [];
  const needle = filter?.toLowerCase();
  for (let i = 0; i < flowNames.length; i += 1) {
    const name = flowNames[i];
    if (!needle || name.toLowerCase().includes(needle)) {
      matching.push({ flowIndex: i, name });
    }
  }
  if (matching.length === 0) {
    throw new Error(
      filter ? `No flows matched filter "${filter}".` : "No flow cases were registered."
    );
  }
  const total = repeat ?? matching.length;
  const jobs: FlowJob[] = [];
  for (let i = 0; i < total; i += 1) {
    const pick = matching[i % matching.length];
    jobs.push({ flowIndex: pick.flowIndex, jobId: i, name: pick.name });
  }
  return jobs;
}

interface PoolState {
  completed: number;
  errors: string[];
  failed: number;
  files: string[];
  filter?: string;
  finish: (err?: Error) => void;
  /** The walk that each worker is busy with. */
  inHand: Map<WorkerProc, FlowJob>;
  isSlow: boolean;
  jobs: FlowJob[] | null;
  nextJob: number;
  passed: number;
  procs: WorkerProc[];
  repeat?: number;
  retired: Set<WorkerProc>;
  spawnWorker: () => void;
  totalFrames: number;
  totalSteps: number;
  /** How many walks each worker was given. */
  walked: Map<WorkerProc, number>;
  workerCount: number;
}

type WorkerOutbound =
  | { files: string[]; isSlow: boolean; type: "init" }
  | { flowIndex: number; jobId: number; type: "run" }
  | { type: "shutdown" };

function sendToWorker(proc: WorkerProc, message: WorkerOutbound) {
  try {
    proc.send(message);
  } catch {
    // It hears nothing any more. Once it has ended, `reportLostWorker` says so.
    proc.kill();
  }
}

/**
 * After so many walks a worker makes room for a fresh one. What a process holds grows slowly for as long
 * as it lives, and `config/test/run-share.ts` counts on a limit, however many walks there will be.
 */
const WALKS_PER_PROCESS = 100;

function dispatchNextJob(state: PoolState, proc: WorkerProc) {
  if (!state.jobs || state.nextJob >= state.jobs.length) {
    state.retired.add(proc);
    sendToWorker(proc, { type: "shutdown" });
    return;
  }
  const walks = state.walked.get(proc) ?? 0;
  if (walks >= WALKS_PER_PROCESS) {
    state.retired.add(proc);
    sendToWorker(proc, { type: "shutdown" });
    // Never both at once: that would be the memory of one worker too many.
    proc.exited.then(() => state.spawnWorker());
    return;
  }
  state.walked.set(proc, walks + 1);
  const job = state.jobs[state.nextJob];
  state.nextJob += 1;
  state.inHand.set(proc, job);
  sendToWorker(proc, { flowIndex: job.flowIndex, jobId: job.jobId, type: "run" });
}

/** Whether that was the last walk. */
function isLastWalk(state: PoolState) {
  if (state.jobs && state.completed === state.jobs.length) {
    state.finish();
    return true;
  }
  return false;
}

function recordWorkerResult(state: PoolState, rawMessage: WorkerInbound, selfProc: WorkerProc) {
  state.inHand.delete(selfProc);
  state.completed += 1;
  if (rawMessage.ok) {
    state.passed += 1;
  } else {
    state.failed += 1;
    state.errors.push(`${rawMessage.name ?? "flow"}: ${rawMessage.error ?? "failed"}`);
  }
  state.totalSteps += isRuntimeNumber(rawMessage.steps) ? rawMessage.steps : 0;
  state.totalFrames += isRuntimeNumber(rawMessage.frames) ? rawMessage.frames : 0;
  if (!isLastWalk(state)) {
    dispatchNextJob(state, selfProc);
  }
}

/**
 * A worker ended by itself, or the computer ended it, such as for want of memory. The walk it had in
 * hand is red and is not run again. Another worker takes the walks that are left.
 */
function reportLostWorker(state: PoolState, proc: WorkerProc) {
  const how = proc.signalCode ? `signal ${proc.signalCode}` : `exit code ${proc.exitCode}`;
  const job = state.inHand.get(proc);
  const who = `Worker ${state.procs.indexOf(proc) + 1} (process ${proc.pid}) ended with ${how}`;
  if (!job) {
    state.finish(new Error(`${who} while it had no walk in hand, so the run stops.`));
    return;
  }
  state.inHand.delete(proc);
  state.retired.add(proc);
  state.completed += 1;
  state.failed += 1;
  state.errors.push(`${job.name}: ${who} in the middle of this walk.`);
  console.error(`${who} in the middle of "${job.name}".`);
  if (!isLastWalk(state) && state.jobs && state.nextJob < state.jobs.length) {
    state.spawnWorker();
  }
}

function handleWorkerMessage(state: PoolState, rawMessage: WorkerInbound, selfProc: WorkerProc) {
  if (rawMessage.type === "booted") {
    sendToWorker(selfProc, { files: state.files, isSlow: state.isSlow, type: "init" });
    return;
  }
  if (rawMessage.type === "init-error") {
    state.finish(
      new Error(`Flow worker failed to initialize flows: ${rawMessage.error ?? "unknown error"}`)
    );
    return;
  }
  if (rawMessage.type === "ready") {
    if (!state.jobs) {
      try {
        state.jobs = buildJobs(rawMessage.flowNames ?? [], state.filter, state.repeat);
      } catch (caught) {
        state.finish(caught instanceof Error ? caught : new Error(String(caught)));
        return;
      }
      const extraWorkers = Math.min(state.workerCount, state.jobs.length) - state.procs.length;
      for (let i = 0; i < extraWorkers; i += 1) {
        state.spawnWorker();
      }
    }
    dispatchNextJob(state, selfProc);
    return;
  }
  if (rawMessage.type === "result") {
    recordWorkerResult(state, rawMessage, selfProc);
  }
}

async function runTier1Pool(
  files: string[],
  filter: string | undefined,
  repeat: number | undefined,
  requestedWorkers: number | undefined,
  isSlow: boolean
): Promise<FlowRunSummary> {
  const tStart = performance.now();
  const workerCount = Math.min(workersFor("flows", { asked: requestedWorkers }), repeat ?? 64);

  const workerEnv = {
    ...process.env,
    NEXT_PUBLIC_APP_URL: "https://citius.test",
    NODE_ENV: "production",
    TZ: "UTC",
  };

  let poolState!: PoolState;
  try {
    await new Promise<void>((resolveAll, rejectAll) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        if (err) {
          rejectAll(err);
        } else {
          resolveAll();
        }
      };

      const spawnWorker = () => {
        if (settled) {
          return;
        }
        const proc = globalThis.Bun.spawn(["bun", FLOW_WORKER_ENTRY], {
          cwd: ROOT,
          env: workerEnv,
          ipc(rawMessage: WorkerInbound, selfProc) {
            handleWorkerMessage(poolState, rawMessage, selfProc);
          },
          stdio: [turnInput(), "inherit", "inherit"],
        });
        poolState.procs.push(proc);
        proc.exited.then(() => {
          if (!(settled || poolState.retired.has(proc))) {
            reportLostWorker(poolState, proc);
          }
        });
      };

      poolState = {
        completed: 0,
        errors: [],
        failed: 0,
        files,
        filter,
        finish,
        inHand: new Map(),
        isSlow,
        jobs: null,
        nextJob: 0,
        passed: 0,
        procs: [],
        repeat,
        retired: new Set(),
        spawnWorker,
        totalFrames: 0,
        totalSteps: 0,
        walked: new Map(),
        workerCount,
      };

      const discoveryFirst = filter !== undefined;
      const initialSpawn = discoveryFirst
        ? 1
        : Math.max(1, Math.min(workerCount, repeat ?? workerCount));
      for (let i = 0; i < initialSpawn; i += 1) {
        spawnWorker();
      }
    });
  } finally {
    for (const proc of poolState.procs) {
      poolState.retired.add(proc);
      try {
        proc.send({ type: "shutdown" });
      } catch {
        // Worker may already have exited.
      }
    }
    for (const proc of poolState.procs) {
      try {
        proc.kill();
      } catch {
        // Ignore already exited worker.
      }
    }
    await Promise.allSettled(poolState.procs.map((proc) => proc.exited));
  }

  const wallMs = Math.max(1, Math.round(performance.now() - tStart));
  const seconds = wallMs / 1000;
  return {
    errors: poolState.errors,
    failed: poolState.failed,
    flowsPerSec: Math.round((poolState.passed / seconds) * 10) / 10,
    framesPerSec: Math.round((poolState.totalFrames / seconds) * 10) / 10,
    mode: "memory",
    passed: poolState.passed,
    stepsPerSec: Math.round((poolState.totalSteps / seconds) * 10) / 10,
    totalFlows: poolState.passed + poolState.failed,
    totalFrames: poolState.totalFrames,
    totalSteps: poolState.totalSteps,
    wallMs,
    workers: Math.min(workerCount, poolState.procs.length),
  };
}

async function runTier2BloodBrowser(
  files: string[],
  filter: string | undefined,
  repeat: number | undefined,
  bloodBrowserBin: string | undefined,
  screenshotDir: string | undefined
): Promise<FlowRunSummary> {
  const tStart = performance.now();
  configureFlowRuntime({
    bloodBrowserBin,
    mode: "blood",
    reuseRoot: false,
    screenshotDir,
  });
  activateFlowRegistry();
  for (const file of files) {
    // biome-ignore lint/performance/noAwaitInLoops: Deterministic registration order.
    await import(file);
  }
  const registered = getRegisteredFlows();
  const jobs = buildJobs(
    registered.map(({ name }) => name),
    filter,
    repeat
  );

  let passed = 0;
  let failed = 0;
  let totalSteps = 0;
  let totalFrames = 0;
  const errors: string[] = [];

  try {
    for (const job of jobs) {
      consumeFlowMetrics();
      const target = registered[job.flowIndex];
      try {
        // biome-ignore lint/performance/noAwaitInLoops: Sequential flows share one persistent CDP browser daemon.
        await target.run();
        passed += 1;
      } catch (caught) {
        failed += 1;
        errors.push(`${target.name}: ${caught instanceof Error ? caught.message : String(caught)}`);
      }
      const metrics = consumeFlowMetrics();
      totalSteps += metrics.steps;
      totalFrames += metrics.frames;
    }
  } finally {
    await closeBloodBrowserHost();
  }

  const wallMs = Math.max(1, Math.round(performance.now() - tStart));
  const seconds = wallMs / 1000;
  return {
    errors,
    failed,
    flowsPerSec: Math.round((passed / seconds) * 10) / 10,
    framesPerSec: Math.round((totalFrames / seconds) * 10) / 10,
    mode: "blood",
    passed,
    screenshotDir,
    stepsPerSec: Math.round((totalSteps / seconds) * 10) / 10,
    totalFlows: passed + failed,
    totalFrames,
    totalSteps,
    wallMs,
    workers: 1,
  };
}

function formatSummary(summary: FlowRunSummary): string {
  const label =
    summary.mode === "blood"
      ? "Tier 2 (blood-browser real layout + PNG screenshots)"
      : `Tier 1 (in-memory happy-dom, ${summary.workers} worker${summary.workers === 1 ? "" : "s"})`;
  const lines = [
    `${label}: ${summary.passed}/${summary.totalFlows} flows passed, ${summary.totalSteps} steps, ${summary.totalFrames} frames in ${(summary.wallMs / 1000).toFixed(2)} s (${summary.flowsPerSec} flows/s, ${summary.stepsPerSec} steps/s, ${summary.framesPerSec} frames/s)`,
  ];
  if (summary.screenshotDir) {
    lines.push(`Screenshots saved to: ${summary.screenshotDir}`);
  }
  if (summary.errors.length > 0) {
    lines.push("Failures:", ...summary.errors.slice(0, 10).map((err) => `  - ${err}`));
  }
  return lines.join("\n");
}

if (import.meta.main) {
  try {
    const parsed = parseCliArguments(process.argv.slice(2), FLOW_CLI);
    if (parsed.help) {
      console.log(formatCliHelp(FLOW_CLI));
    } else {
      const files = discoverFlowFiles(FLOWS_DIR);
      if (files.length === 0) {
        throw new Error(`No flow files found under ${FLOWS_DIR}`);
      }
      const envBrowser = process.env.FLOW_BROWSER?.trim().toLowerCase();
      const useBrowser =
        (isRuntimeBoolean(parsed.values.browser) && parsed.values.browser) ||
        envBrowser === "blood" ||
        envBrowser === "1" ||
        envBrowser === "true";
      const filter = isRuntimeString(parsed.values.filter) ? parsed.values.filter : undefined;
      const repeat = parsePositiveInt(
        isRuntimeString(parsed.values.repeat) ? parsed.values.repeat : undefined,
        "repeat"
      );
      const workers = parsePositiveInt(
        isRuntimeString(parsed.values.workers) ? parsed.values.workers : process.env.FLOW_WORKERS,
        "workers"
      );
      const bloodBrowserBin = isRuntimeString(parsed.values["blood-browser-bin"])
        ? parsed.values["blood-browser-bin"]
        : process.env.BLOOD_BROWSER_BIN;
      const screenshotDir = isRuntimeString(parsed.values["screenshots-dir"])
        ? parsed.values["screenshots-dir"]
        : process.env.FLOW_SCREENSHOT_DIR;
      const jsonOutput = isRuntimeBoolean(parsed.values.json) && parsed.values.json;

      if ((filter === undefined && repeat === undefined) || writesRecords()) {
        await waitForTurn({ write: console.error });
      } else {
        await stepAside();
      }
      const summary = useBrowser
        ? await runTier2BloodBrowser(
            drawnFlowFiles(),
            filter,
            repeat,
            bloodBrowserBin,
            screenshotDir
          )
        : await runTier1Pool(files, filter, repeat, workers, parsed.values.slow === true);

      console.log(jsonOutput ? JSON.stringify(summary) : formatSummary(summary));
      process.exit(summary.failed > 0 ? 1 : 0);
    }
  } catch (caught) {
    const error = caught instanceof Error ? caught.message : String(caught);
    console.error(error);
    // Whoever reads only the summary hears of it as well.
    if (process.argv.includes("--json")) {
      console.log(JSON.stringify({ error }));
    }
    process.exitCode = 1;
  }
}
