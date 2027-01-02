import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { formatCliHelp, parseCliArguments } from "../config/commands/cli";
import { problemsWithSpecs, runsInMemory } from "../config/e2e/signed-in/realBrowserSpecs";
import { coreShare, stepAside, waitForTurn, workersFor } from "../config/test/run-share";
import { turnInput } from "../config/test/turn";
import known from "../e2e/layout/known-crm-faults.json";
import { type LayoutCheck, startLayoutCheck } from "../src/flows/browser/layoutCheck";
import type { KeptScreen } from "../src/flows/browser/screens";
import { type AppStyles, prepareStyles } from "../src/flows/browser/styles";
import type { WorkerNews } from "../src/flows/browser/worker";
import { isRuntimeString } from "../src/lib/runtimeValues";

const SHARD = /^(\d+)\/(\d+)$/;
const EVERY_NAME = /./;
/** More do not end sooner: the last ones wait for the longest flow. */
const MOST_WORKERS = 8;

/**
 * Runs the signed-in specs (e2e/specs) on the real screens and the real Convex functions in memory,
 * and has a real layout engine draw every screen they were on. docs/E2E_TESTING.md explains both.
 */
const CLI = {
  command: "bun run test:crm-flows --",
  description:
    "Run the signed-in CRM specs in memory, on the made-up company, and check the layout of every " +
    "screen they open. Needs no browser, backend, secret or running server.",
  options: [
    { description: "Only flows whose name matches this pattern", name: "filter", type: "string" },
    { description: "Name every flow with its time", name: "list", type: "boolean" },
    { description: "Leave the layout check out", name: "no-layout", type: "boolean" },
    {
      description: "Save pictures of the screens in this folder",
      name: "pictures",
      type: "string",
    },
    { description: "Run everything this many times", name: "repeat", type: "string" },
    { description: "One part of the flows, as 1/2", name: "shard", type: "string" },
    {
      description: "Processes side by side (one for each core this run may take)",
      name: "workers",
      type: "string",
    },
  ],
} as const;

const ROOT = resolve(import.meta.dir, "..");
const SPECS = join(ROOT, "e2e/specs");
const WORKER = join(ROOT, "src/flows/browser/worker.ts");
/** The specs with the longest flows start first, so that no core waits for one at the end. */
const LONGEST = [
  "critical-path",
  "sidebar",
  "passenger-import",
  "ownRecords",
  "ownButtons",
  "phoneMenu",
];
/** Far longer than any flow takes. One that hangs may not hold the job until its limit. */
const FLOW_LIMIT_MS = 90_000;

const startedAt = performance.now();
const seconds = () => ((performance.now() - startedAt) / 1000).toFixed(1);
const say = (line: string) => console.log(`[${seconds().padStart(5)}s] ${line}`);

interface Result {
  /** The names of the flows that passed. */
  done: Set<string>;
  failed: string[];
  passed: number;
  steps: number;
}

function wholeNumber(value: boolean | string | undefined, name: string, otherwise: number) {
  if (value === undefined) {
    return otherwise;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`--${name} takes a whole number from 1, not ${String(value)}`);
  }
  return number;
}

function specFiles() {
  const rank = (spec: string) => {
    const place = LONGEST.findIndex((name) => spec.includes(name));
    return place < 0 ? LONGEST.length : place;
  };
  const files = readdirSync(SPECS, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ name, parentPath }) => relative(SPECS, join(parentPath, name)));
  const problems = problemsWithSpecs(files, (spec) => readFileSync(join(SPECS, spec), "utf8"));
  if (problems.length > 0) {
    throw new Error(`In e2e/specs:\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
  }
  return files
    .filter(runsInMemory)
    .sort((one, other) => rank(one) - rank(other) || one.localeCompare(other))
    .map((spec) => join(SPECS, spec));
}

/** Every nth flow, so that each part gets its share of the long ones. */
function chooseShard(value: boolean | string | undefined) {
  if (value === undefined) {
    return () => true;
  }
  const [, part = 0, parts = 0] = (SHARD.exec(String(value)) ?? []).map(Number);
  if (part < 1 || part > parts) {
    throw new Error(`--shard takes a part such as 1/2, not ${String(value)}`);
  }
  return (_name: string, index: number) => index % parts === part - 1;
}

const workerEnvironment = {
  ...process.env,
  E2E_SHARED_FOLDER: mkdtempSync(join(tmpdir(), "crm-flows-")),
  NEXT_PUBLIC_APP_URL: "http://localhost:4300",
  NEXT_PUBLIC_CONVEX_SITE_URL: "https://flow.convex.site",
  NEXT_PUBLIC_CONVEX_URL: "https://flow.convex.cloud",
  NODE_ENV: "production",
  TZ: "UTC",
};

interface Run {
  choose: (names: string[]) => number[];
  files: string[];
  isListed: boolean;
  layout: LayoutCheck | null;
  /** The flows still to run, once the first worker has named them all. */
  line: number[] | null;
  names: string[];
  result: Result;
  /** What the drawn screens hold between them. */
  seen: Set<string>;
  styles: string;
}

/** A screen is drawn for what it adds. Another role's same page with fewer buttons adds nothing. */
function drawScreen({ layout, seen }: Run, screen: KeptScreen) {
  const added = screen.parts.filter((part) => !seen.has(part));
  for (const part of added) {
    seen.add(part);
  }
  if (added.length > 0 || screen.picture) {
    layout?.take(screen);
  }
}

function noteResult(
  { isListed, names, result }: Run,
  { error, index = 0, ms = 0, ok, steps = 0 }: WorkerNews
) {
  result.steps += steps;
  if (!ok) {
    result.failed.push(`${names[index]}\n${error}`);
    say(`FAILED ${names[index]}\n${error}\n`);
    // At once: a run that breaks off later still leaves this on the pull request.
    annotate("Signed-in CRM", `${names[index]}\n${error}`);
    return;
  }
  result.passed += 1;
  result.done.add(names[index] ?? "");
  if (isListed) {
    say(`passed ${names[index]} (${Math.round(ms)} ms)`);
  }
}

/** One process that runs flow after flow until none is left. */
function startWorker(run: Run) {
  return new Promise<void>((done, fail) => {
    let isStopping = false;
    let running: number | null = null;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const child = globalThis.Bun.spawn(["bun", WORKER], {
      cwd: ROOT,
      env: workerEnvironment,
      ipc: (told: WorkerNews) => {
        // An error thrown in here would reach nobody, and the run would wait for ever.
        try {
          hear(told);
        } catch (error) {
          fail(error);
          child.kill();
        }
      },
      stdio: [turnInput(), "inherit", "inherit"],
    });
    const next = () => {
      clearTimeout(limit);
      running = run.line?.shift() ?? null;
      if (running === null) {
        isStopping = true;
        child.send({ type: "stop" });
        return;
      }
      const name = run.names[running] ?? "";
      limit = setTimeout(() => {
        fail(new Error(`${name} did not end within ${FLOW_LIMIT_MS / 1000} s`));
        child.kill();
      }, FLOW_LIMIT_MS);
      child.send({ index: running, type: "run" });
    };
    const hear = (told: WorkerNews) => {
      switch (told.type) {
        case "up":
          child.send({
            files: run.files,
            layout: run.layout !== null,
            styles: run.styles,
            type: "start",
          });
          break;
        case "ready":
          run.names = told.flows ?? [];
          run.line ??= run.choose(run.names);
          next();
          break;
        case "screen":
          if (told.screen) {
            drawScreen(run, told.screen);
          }
          break;
        case "done":
          noteResult(run, told);
          next();
          break;
        default:
          throw new Error(`A worker could not start: ${told.error}`);
      }
    };
    child.exited.then((code) => {
      clearTimeout(limit);
      if (isStopping) {
        done();
      } else {
        const during = run.names[running ?? -1] ?? "its start";
        fail(new Error(`A worker ended with code ${code} during ${during}`));
      }
    });
  });
}

async function runFlows(
  options: Pick<Run, "choose" | "isListed" | "layout" | "styles">,
  workers: number
) {
  const run: Run = {
    ...options,
    files: specFiles(),
    line: null,
    names: [],
    result: { done: new Set(), failed: [], passed: 0, steps: 0 },
    seen: new Set(),
  };
  await Promise.all(Array.from({ length: workers }, () => startWorker(run)));
  return run.result;
}

/** GitHub shows these on the pull request itself. */
function annotate(title: string, text: string) {
  if (process.env.GITHUB_ACTIONS) {
    const plain = text.replaceAll("%", "%25").replaceAll("\r", "").replaceAll("\n", "%0A");
    console.log(`::error title=${title.replace(/[,:\n%]/g, " ")}::${plain}`);
  }
}

async function main() {
  const { help, values } = parseCliArguments(process.argv.slice(2), CLI);
  if (help) {
    console.log(formatCliHelp(CLI));
    return 0;
  }
  const filter = isRuntimeString(values.filter) ? new RegExp(values.filter, "i") : EVERY_NAME;
  const repeat = wholeNumber(values.repeat, "repeat", 1);
  const isMine = chooseShard(values.shard);
  const asked = wholeNumber(values.workers, "workers", Math.min(MOST_WORKERS, coreShare()));
  // A chosen few go on beside another check, as chosen tests do. All of them wait for their turn.
  await (values.filter === undefined ? waitForTurn() : stepAside());
  const workers = workersFor("crm", { asked });
  const styles = await prepareStyles(ROOT);
  const { css }: AppStyles = await globalThis.Bun.file(styles).json();
  const pictures = isRuntimeString(values.pictures) ? resolve(values.pictures) : undefined;
  const layout = values["no-layout"] ? null : startLayoutCheck({ css, pictures, root: ROOT });

  const { done, failed, passed, steps } = await runFlows(
    {
      choose: (names) => {
        const chosen = names
          .map((name, index) => ({ index, name }))
          .filter(({ name }) => filter.test(name))
          .filter(({ name }, index) => isMine(name, index))
          .map(({ index }) => index);
        if (chosen.length === 0) {
          throw new Error(
            "No flow has such a name. The specs in config/e2e/signed-in/realBrowserSpecs.ts run " +
              "with `bun run test:e2e:signed-in`."
          );
        }
        return Array.from({ length: repeat }, () => chosen).flat();
      },
      isListed: values.list === true,
      layout,
      styles,
    },
    workers
  );
  say(`${passed} of ${passed + failed.length} flows passed, ${steps} steps`);
  let isLaidOut = true;
  if (layout) {
    const { checked, faults, met, pictures: saved, screens } = await layout.finish();
    // A fault that is mended may not stay on the list, where it would hide the next one of its name.
    const mended = known.filter(({ fault, flow }) => done.has(flow) && !met.has(fault));
    if (mended.length > 0) {
      faults.push({
        faults: mended.map(({ fault }) => fault),
        screen: "today: mended, so take it out of e2e/layout/known-crm-faults.json",
      });
    }
    isLaidOut = faults.length === 0;
    say(
      `${screens} screens drawn, ${checked} buttons, links and fields within reach` +
        (saved > 0 ? `, ${saved} pictures saved` : "")
    );
    for (const { faults: found, screen } of faults) {
      const text = `${screen}\n${found.map((fault) => `  ${fault}`).join("\n")}`;
      say(`FAILED layout of ${text}\n`);
      annotate("Layout", text);
    }
  }
  if (failed.length > 0) {
    say(`Failed:\n${failed.map((failure) => `  ${failure.split("\n")[0]}`).join("\n")}`);
  }
  return failed.length === 0 && isLaidOut ? 0 : 1;
}

try {
  process.exit(await main());
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(reason);
  annotate("Signed-in CRM", reason);
  process.exit(1);
}
