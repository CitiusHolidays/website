import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRuntimeString } from "../../src/lib/runtimeValues";
import { formatCliHelp, parseCliArguments } from "../commands/cli";
import { coreShare, waitForTurn } from "../test/run-share";
import { changedLines, changedTests, REPOSITORY } from "./changedLines";
import { Lane } from "./lane";
import { CONVEX_TEST, findNearbyTests } from "./nearbyTests";
import type { Fault, FaultPlan, Reach } from "./plan";
import { plantFaults } from "./plantFaults";

const CLI = {
  command: "bun run test:faults --",
  description:
    "Plant small faults on the lines you changed, one at a time, and see whether a test notices. " +
    "A fault nobody notices is a line without a real test. See docs/PLANTED_FAULTS.md.",
  options: [
    { description: "Compare with this commit or branch", name: "since", type: "string" },
    { description: "Stop after this many seconds", name: "seconds", type: "string" },
    { description: "Try only this fault", name: "fault", type: "string" },
  ],
} as const;

const USUAL_SECONDS = 150;
/** The part of the time that finding out which test runs which line may take. */
const REACH_SHARE = 0.4;
const FAR_REACH_SHARE = 0.6;
const TESTS_PER_FILE = 10;
/** With time left, what the nearest tests did not notice is tried on this many. */
const FAR_TESTS_PER_FILE = 60;
const FIRST_TESTS = 6;
const MOST_TESTS = 60;
/** Faults here come first, and are named first: money, access, deletion and consent. */
const CRITICAL =
  /access|actionGates|approv|audit|cashfree|consent|delet|entitle|expense|finance|gateway|invoice|money|payment|permission|purge|refund|retention|roles?[A-Z.]|session/i;

type Outcome = "caught" | "nobody runs it" | "not tried" | "unnoticed";

interface Tried {
  by?: string;
  fault: Fault;
  outcome: Outcome;
}

function plantAll(since: string) {
  const plan: FaultPlan = { sources: {} };
  const faults: Fault[] = [];
  const nearby = findNearbyTests(FAR_TESTS_PER_FILE);
  // A change brings its own checks, so its tests go before every other.
  const own = changedTests(since);
  const tests = {
    bun: new Set(own.filter((file) => !CONVEX_TEST.test(file))),
    convex: new Set(own.filter((file) => CONVEX_TEST.test(file))),
  };
  const changed = [...changedLines(since)].toSorted(
    ([one], [other]) => Number(CRITICAL.test(other)) - Number(CRITICAL.test(one))
  );
  const near = changed.flatMap(([file, lines]) => {
    const found = nearby(file);
    if (!found) {
      return [];
    }
    const text = readFileSync(join(REPOSITORY, file), "utf8");
    const planted = plantFaults(file, text, lines, faults.length + 1);
    if (planted.faults.length === 0) {
      return [];
    }
    const written = text.split("\n");
    faults.push(
      ...planted.faults.map((fault) => ({
        ...fault,
        file,
        text: written[fault.line - 1]?.trim() ?? "",
      }))
    );
    plan.sources[join(REPOSITORY, file)] = planted.source;
    return [{ ...found, file }];
  });
  // The nearest test of every file first, then the next nearest: time may run out.
  for (let place = 0; place < TESTS_PER_FILE; place += 1) {
    for (const { bun, convex } of near) {
      for (const [kind, file] of [
        ["bun", bun[place]],
        ["convex", convex[place]],
      ] as const) {
        if (file) {
          tests[kind].add(file);
        }
      }
    }
  }
  return { faults, near, plan, tests };
}

/** Takes jobs one by one in every lane until they, or the time, run out. */
async function inLanes<Job>(
  lanes: readonly Lane[],
  jobs: readonly Job[],
  deadline: number,
  work: (lane: Lane, job: Job) => Promise<void>
) {
  const waiting = [...jobs];
  await Promise.all(
    lanes.map(async (lane) => {
      while (Date.now() < deadline) {
        const job = waiting.shift();
        if (job === undefined) {
          return;
        }
        // biome-ignore lint/performance/noAwaitInLoops: each lane does one job at a time.
        await work(lane, job);
      }
    })
  );
}

async function findReaches(
  lanes: readonly Lane[],
  { bun, convex }: { bun: ReadonlySet<string>; convex: ReadonlySet<string> },
  deadline: number
) {
  const reaches: Reach[] = [];
  const broken: string[] = [];
  const jobs = [
    ...[...convex].map((file) => ({ file, kind: "convex" as const })),
    ...[...bun].map((file) => ({ file, kind: "bun" as const })),
  ];
  // Both kinds in turn, so that neither uses up the time.
  const mixed = jobs
    .map((job, index) => ({
      job,
      place: job.kind === "convex" ? index : index - convex.size + 0.5,
    }))
    .toSorted((one, other) => one.place - other.place)
    .map(({ job }) => job);
  await inLanes(lanes, mixed, deadline, async (lane, { file, kind }) => {
    if (kind === "bun") {
      const reach = await lane.bunReach(file);
      if (reach) {
        reaches.push(reach);
      } else {
        broken.push(file);
      }
      return;
    }
    const reply = await lane.askConvex({ files: [file], kind: "reach" }, 60_000);
    if (reply?.kind === "reach") {
      reaches.push(...reply.reaches);
      broken.push(...reply.broken);
    } else {
      broken.push(file);
    }
  });
  if (reaches.length === 0 && broken.length > 0) {
    throw new Error(
      `None of the tests runs without a fault either, so they can judge nothing. Mend them first: ${broken.join(", ")}`
    );
  }
  return { broken, reaches };
}

const isConvexTest = (reach: Reach): reach is Reach & { test: string } =>
  isRuntimeString(reach.test);

/** The quickest test of every file, then the next of every file; the nearest files go first. */
function fromEveryFile<One extends Reach>(meets: readonly One[], files: readonly string[]) {
  const places = new Map<string, number>();
  return meets
    .toSorted((one, other) => one.ms - other.ms)
    .map((reach) => {
      const place = places.get(reach.file) ?? 0;
      places.set(reach.file, place + 1);
      return { place, reach };
    })
    .toSorted(
      (one, other) =>
        one.place - other.place || files.indexOf(one.reach.file) - files.indexOf(other.reach.file)
    )
    .map(({ reach }) => reach);
}

async function tryFault(
  lane: Lane,
  fault: Fault,
  reaches: readonly Reach[],
  nearest: readonly string[]
): Promise<Tried> {
  const meets = reaches.filter(({ faults }) => faults.includes(fault.id));
  if (meets.length === 0) {
    return { fault, outcome: "nobody runs it" };
  }
  const convex = fromEveryFile(meets.filter(isConvexTest), nearest);
  const rounds = [convex.slice(0, FIRST_TESTS), convex.slice(FIRST_TESTS, MOST_TESTS)];
  const bun = meets.filter((reach) => !isConvexTest(reach)).map(({ file }) => file);
  if (bun.length > 0) {
    const passes = await lane.bunPasses(bun, fault.id);
    if (passes === false) {
      return { by: bun.join(", "), fault, outcome: "caught" };
    }
    if (passes === null) {
      return { fault, outcome: "not tried" };
    }
  }
  for (const tests of rounds.filter((round) => round.length > 0)) {
    // biome-ignore lint/performance/noAwaitInLoops: the slower tests run only when the quick ones notice nothing.
    const reply = await lane.askConvex({ fault: fault.id, kind: "try", tests });
    if (reply === null) {
      return { by: "a test that no longer ended", fault, outcome: "caught" };
    }
    if (reply.kind === "try" && reply.caughtBy) {
      return { by: reply.caughtBy, fault, outcome: "caught" };
    }
  }
  return { fault, outcome: "unnoticed" };
}

/** One fault of every file, then the next of every file, so a time limit leaves no file out. */
function inTurns(faults: readonly Fault[]) {
  const places = new Map<string, number>();
  return faults
    .map((fault) => {
      const place = places.get(fault.file) ?? 0;
      places.set(fault.file, place + 1);
      return { critical: CRITICAL.test(fault.file), fault, place };
    })
    .toSorted(
      (one, other) => Number(other.critical) - Number(one.critical) || one.place - other.place
    )
    .map(({ fault }) => fault);
}

const describeFault = ({ file, id, line, text, what }: Fault) =>
  `  ${file}:${line}  ${what} (fault ${id})\n      ${text}`;

function report(tried: readonly Tried[], total: number, seconds: number) {
  const of = (outcome: Outcome) => tried.filter((one) => one.outcome === outcome);
  const unnoticed = of("unnoticed").map(({ fault }) => fault);
  const notRun = of("nobody runs it").map(({ fault }) => fault);
  const untried = total - tried.length + of("not tried").length;
  const lines = [
    `Planted ${total} faults on the changed lines, tried ${total - untried} in ${seconds} s: ` +
      `${of("caught").length} caught, ${unnoticed.length} unnoticed, ${notRun.length} on lines no nearby test runs, ${untried} not tried.`,
  ];
  const listed = (title: string, faults: readonly Fault[]) => {
    if (faults.length > 0) {
      lines.push("", title, ...faults.map(describeFault));
    }
  };
  listed(
    "MONEY, ACCESS, DELETION, CONSENT: the tests ran these lines and noticed nothing. Add a check, or say why none is needed:",
    unnoticed.filter(({ file }) => CRITICAL.test(file))
  );
  listed(
    "The tests ran these lines and noticed nothing:",
    unnoticed.filter(({ file }) => !CRITICAL.test(file))
  );
  if (notRun.length > 0) {
    const places = Map.groupBy(notRun, ({ file }) => file);
    lines.push("", "No nearby test runs these lines:");
    for (const [file, faults] of places) {
      lines.push(`  ${file}:${[...new Set(faults.map(({ line }) => line))].join(", ")}`);
    }
  }
  if (unnoticed.length > 0) {
    lines.push(
      "",
      `Repeat one: ${CLI.command} --fault ${unnoticed[0]?.id}. See docs/PLANTED_FAULTS.md.`
    );
  }
  return lines.join("\n");
}

const isOpen = ({ outcome }: Tried) => outcome === "unnoticed" || outcome === "nobody runs it";

/** Tries what the nearest tests did not notice on the farther ones, before anybody is told of it. */
async function askFarTests(
  lanes: readonly Lane[],
  tried: readonly Tried[],
  { near, tests }: Pick<ReturnType<typeof plantAll>, "near" | "tests">,
  deadline: number
): Promise<Tried[]> {
  const files = new Set(tried.filter(isOpen).map(({ fault }) => fault.file));
  const concerned = near.filter(({ file }) => files.has(file));
  const far = {
    bun: new Set(concerned.flatMap(({ bun }) => bun).filter((file) => !tests.bun.has(file))),
    convex: new Set(
      concerned.flatMap(({ convex }) => convex).filter((file) => !tests.convex.has(file))
    ),
  };
  const left = deadline - Date.now();
  if (far.bun.size + far.convex.size === 0 || left < 0) {
    return [...tried];
  }
  const { reaches } = await findReaches(lanes, far, Date.now() + left * FAR_REACH_SHARE);
  const answers = new Map(tried.map((one) => [one.fault.id, one]));
  const open = tried.filter(isOpen).map(({ fault }) => fault);
  await inLanes(lanes, open, deadline, async (lane, fault) => {
    const again = await tryFault(lane, fault, reaches, [...far.convex]);
    if (again.outcome === "caught" || again.outcome === "unnoticed") {
      answers.set(fault.id, again);
    }
  });
  return [...answers.values()];
}

async function main() {
  const { help, values } = parseCliArguments(process.argv.slice(2), CLI);
  if (help) {
    console.info(formatCliHelp(CLI));
    return;
  }
  await waitForTurn();
  const started = Date.now();
  const limit = Number(values.seconds ?? USUAL_SECONDS) * 1000;
  if (!(limit > 0)) {
    throw new Error("--seconds has to be a number above 0");
  }
  const deadline = started + limit;
  const { faults, near, plan, tests } = plantAll(String(values.since ?? "origin/main"));
  const wanted = values.fault ? faults.filter(({ id }) => id === Number(values.fault)) : faults;
  if (wanted.length === 0) {
    console.info(
      values.fault ? `There is no fault ${values.fault}` : "No changed line can hold a fault."
    );
    return;
  }
  const folder = mkdtempSync(join(tmpdir(), "planted-faults-"));
  const planFile = join(folder, "plan.json");
  writeFileSync(planFile, JSON.stringify(plan));
  // One core stays free for the person at the computer.
  const count = Math.max(1, Math.min(6, coreShare() - 1));
  const lanes = Array.from({ length: count }, () => new Lane(folder, planFile));
  const close = () => {
    for (const lane of lanes) {
      lane.close();
    }
  };
  const stop = setTimeout(close, limit + 5000);
  try {
    const { broken, reaches } = await findReaches(lanes, tests, started + limit * REACH_SHARE);
    const tried: Tried[] = [];
    await inLanes(lanes, inTurns(wanted), deadline, async (lane, fault) => {
      const one = await tryFault(lane, fault, reaches, [...tests.convex]);
      tried.push(Date.now() < deadline + 5000 ? one : { fault, outcome: "not tried" });
    });
    const settled = await askFarTests(lanes, tried, { near, tests }, deadline);
    console.info(report(settled, wanted.length, Math.round((Date.now() - started) / 1000)));
    if (broken.length > 0) {
      console.info(
        `\nLeft out, because they fail without any fault or take too long: ${broken.join(", ")}`
      );
    }
    if (values.fault) {
      console.info(
        settled.map(({ by, outcome }) => `${outcome}${by ? ` by ${by}` : ""}`).join("\n")
      );
    }
  } finally {
    clearTimeout(stop);
    close();
    rmSync(folder, { force: true, recursive: true });
  }
}

await main();
