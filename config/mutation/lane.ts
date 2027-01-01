import { type ChildProcessByStdio, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { REPOSITORY } from "./changedLines";
import {
  type ConvexReply,
  type ConvexRequest,
  FAULT_VARIABLE,
  PLAN_VARIABLE,
  REACH_VARIABLE,
  type Reach,
} from "./plan";

/** Longer than any honest test of ours: a fault that makes a loop endless is stopped here. */
const STUCK_MS = 25_000;
const MARK = "FAULTS ";

type Warm = ChildProcessByStdio<Writable, Readable, null>;

/** One of the things that run at the same time: Bun runs one by one, and one warm Vitest. */
export class Lane {
  readonly #folder: string;
  readonly #plan: string;
  readonly #children = new Set<{ kill: (signal: "SIGKILL") => boolean }>();
  #warm: Warm | undefined;
  #closed = false;

  constructor(folder: string, plan: string) {
    this.#folder = folder;
    this.#plan = plan;
  }

  /** Runs whole Bun test files; true when they pass. Null when it was stopped from outside. */
  #bun(files: readonly string[], fault: number, reach?: string): Promise<boolean | null> {
    const { promise, resolve } = Promise.withResolvers<boolean | null>();
    const child = spawn(
      "bun",
      [
        "test",
        "--isolate",
        "--bail",
        "--preload",
        fileURLToPath(import.meta.resolve("./bunPreload.ts")),
        ...files.map((file) => `./${file}`),
      ],
      {
        cwd: REPOSITORY,
        env: {
          ...process.env,
          [FAULT_VARIABLE]: String(fault),
          [PLAN_VARIABLE]: this.#plan,
          [REACH_VARIABLE]: reach ?? "",
        },
        stdio: "ignore",
      }
    );
    this.#children.add(child);
    const stuck = setTimeout(() => child.kill("SIGKILL"), STUCK_MS);
    child.once("close", (status) => {
      clearTimeout(stuck);
      this.#children.delete(child);
      resolve(this.#closed ? null : status === 0);
    });
    return promise;
  }

  async bunReach(file: string): Promise<Reach | null> {
    const reach = join(this.#folder, `${file.replaceAll("/", "_")}.json`);
    const started = performance.now();
    const passed = await this.#bun([file], 0, reach);
    return passed && existsSync(reach)
      ? {
          faults: JSON.parse(readFileSync(reach, "utf8")),
          file,
          ms: performance.now() - started,
        }
      : null;
  }

  bunPasses(files: readonly string[], fault: number) {
    return this.#bun(files, fault);
  }

  #startWarm(): Warm {
    const child = spawn(
      "node",
      ["--no-warnings", fileURLToPath(import.meta.resolve("./convexWorker.mts"))],
      {
        cwd: REPOSITORY,
        env: { ...process.env, [PLAN_VARIABLE]: this.#plan },
        stdio: ["pipe", "pipe", "ignore"],
      }
    );
    this.#children.add(child);
    this.#warm = child;
    child.once("close", () => {
      this.#children.delete(child);
      if (this.#warm === child) {
        this.#warm = undefined;
      }
    });
    return child;
  }

  /** The warm Vitest's answer; null when it got stuck, and then the next one is started anew. */
  askConvex(request: ConvexRequest, patienceMs = STUCK_MS): Promise<ConvexReply | null> {
    const { promise, resolve } = Promise.withResolvers<ConvexReply | null>();
    const child = this.#warm ?? this.#startWarm();
    const lines = createInterface({ input: child.stdout });
    const stuck = setTimeout(() => child.kill("SIGKILL"), patienceMs);
    const finish = (reply: ConvexReply | null) => {
      clearTimeout(stuck);
      child.removeListener("close", gone);
      lines.close();
      resolve(reply);
    };
    const gone = () => finish(null);
    child.once("close", gone);
    lines.on("line", (line) => {
      if (line.startsWith(MARK)) {
        finish(JSON.parse(line.slice(MARK.length)));
      }
    });
    child.stdin.write(`${JSON.stringify(request)}\n`);
    return promise;
  }

  close() {
    this.#closed = true;
    for (const child of this.#children) {
      child.kill("SIGKILL");
    }
  }
}
