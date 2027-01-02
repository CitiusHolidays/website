import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { turnInput } from "../../test/turn";

const READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 100;
const STOP_TIMEOUT_MS = 5000;
const LOG_TAIL_LINES = 40;

interface ProcessOptions {
  env: NodeJS.ProcessEnv;
  /** Receives everything the process prints. Without one it prints to this command's own output. */
  log?: string;
}

export interface StartedProcess {
  exitCode: () => number | null;
  exited: Promise<number>;
  log?: string;
  pid: number;
}

/** Everything this command started that has not ended, and so everything it may stop. */
const running = new Set<StartedProcess>();

function logTail(log?: string) {
  if (!log) {
    return "";
  }
  return readFileSync(log, "utf8").trimEnd().split("\n").slice(-LOG_TAIL_LINES).join("\n");
}

/** Starts a process in its own group, so stopping it also stops what it started and nothing else. */
export async function startProcess(
  command: string,
  args: readonly string[],
  { env, log }: ProcessOptions
): Promise<StartedProcess> {
  const output = log ? openSync(log, "w", 0o600) : "inherit";
  const child = spawn(command, args, { detached: true, env, stdio: [turnInput(), output, output] });
  if (output !== "inherit") {
    closeSync(output);
  }
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", resolve);
  });
  const { pid } = child;
  if (pid === undefined) {
    throw new Error(`${command} started without a process id`);
  }
  const started: StartedProcess = {
    exitCode: () => child.exitCode,
    exited: new Promise((resolve) => {
      child.once("exit", (code) => {
        running.delete(started);
        resolve(code ?? 1);
      });
    }),
    log,
    pid,
  };
  running.add(started);
  return started;
}

export async function runToEnd(command: string, args: readonly string[], options: ProcessOptions) {
  const started = await startProcess(command, args, options);
  const code = await started.exited;
  if (code !== 0) {
    throw new Error(`${command} ${args[0] ?? ""} exited with ${code}\n${logTail(options.log)}`);
  }
}

export async function waitUntil(
  name: string,
  started: StartedProcess,
  isReady: () => Promise<boolean>
) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline && started.exitCode() === null) {
    // biome-ignore lint/performance/noAwaitInLoops: each probe follows the one before it
    if (await isReady()) {
      return;
    }
    await delay(READY_POLL_MS);
  }
  throw new Error(`${name} did not start\n${logTail(started.log)}`);
}

function signalGroup({ pid }: StartedProcess, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group ended on its own.
  }
}

async function stop(started: StartedProcess) {
  signalGroup(started, "SIGTERM");
  await Promise.race([started.exited, delay(STOP_TIMEOUT_MS, undefined, { ref: false })]);
  // Also ends a child that outlived the process it belongs to.
  signalGroup(started, "SIGKILL");
}

export async function stopStartedProcesses() {
  await Promise.all([...running].map(stop));
}

/** Removes the record of a run on this throwaway target. A run on any other target keeps its record. */
export function clearStoppedRun(record: string, targetId: string) {
  if (existsSync(record) && readFileSync(record, "utf8").includes(`"${targetId}"`)) {
    rmSync(record);
  }
}

export function isRunning(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function portIsFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen({ host: "127.0.0.1", port }, () => server.close(() => resolve(true)));
  });
}

/**
 * The first free port at or after each preferred one. The same ports as last time keep the build
 * cache warm, because the browser code holds the backend's address.
 */
export async function freePorts(preferred: readonly number[]) {
  const chosen: number[] = [];
  for (const start of preferred) {
    let port = start;
    // biome-ignore lint/performance/noAwaitInLoops: each port is chosen after the one before it
    while (chosen.includes(port) || !(await portIsFree(port))) {
      port += 1;
    }
    chosen.push(port);
  }
  return chosen;
}
