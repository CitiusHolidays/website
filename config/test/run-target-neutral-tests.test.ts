import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { buildCoverageEnv } from "../release/coverage-ratchet";
import {
  BUN_PATH_IGNORES,
  filesForZone,
  filesInReport,
  filesOutOfSight,
  HOSTED_TIME_ZONE,
  OTHER_TIME_ZONES,
  parseClockReport,
  STAFF_TIME_ZONE,
  timingArgs,
} from "./bun-suite";
import { availableOnLinux, availableOnMac } from "./memory";
import {
  coreShare,
  isFewTests,
  isFullSpeed,
  memoryShare,
  needOf,
  splitShare,
  stepAside,
  waitForTurn,
  workersFor,
  writesRecords,
} from "./run-share";
import {
  classifyTargetNeutralTestArgs,
  readsDatesInTheWest,
  takeLane,
} from "./run-target-neutral-tests";
import { isTurnTaken, TURN_FILE, TURN_VARIABLE } from "./turn";

const OWN_SCRIPT = /(?:config|scripts)\/\S+\.ts/;
const PRESSES_A_TARGET = /playwright test|cleanup-run/;
const TAKES_TURN = /\bawait (?:turnFor|waitForTurn)\(|\? waitForTurn\(\)/;
const COVERAGE_WITHOUT_LIMIT_PATTERN = /coverageDir\s*\? \["--coverage",[^\]]*\]\s*: \[serial\]/;

async function waitUntil(isReady: () => boolean) {
  while (!isReady()) {
    // biome-ignore lint/performance/noAwaitInLoops: this is the wait.
    await new Promise((done) => setTimeout(done, 5));
  }
}

describe("Target-neutral test runner selection", () => {
  test("Composes both lanes only for the unfiltered broad command", () => {
    expect(classifyTargetNeutralTestArgs([])).toEqual({ bun: true, convex: true });
  });

  test("Preserves focused Bun and Convex integration commands without double discovery", () => {
    expect(classifyTargetNeutralTestArgs(["src/example.test.ts"])).toEqual({
      bun: true,
      convex: false,
    });
    expect(classifyTargetNeutralTestArgs(["convex/example.convex.integration.ts"])).toEqual({
      bun: false,
      convex: true,
    });
    expect(() =>
      classifyTargetNeutralTestArgs(["src/example.test.ts", "convex/example.convex.integration.ts"])
    ).toThrow("either Bun tests or Convex integration tests");
  });

  test("Reads dates on a western clock once for each full run, and not for chosen files", () => {
    expect(readsDatesInTheWest([], classifyTargetNeutralTestArgs([]))).toBe(true);
    expect(readsDatesInTheWest([], { bun: true })).toBe(true);
    expect(readsDatesInTheWest([], { bun: false })).toBe(false);
    expect(readsDatesInTheWest(["src/example.test.ts"], { bun: true })).toBe(false);
    expect(readsDatesInTheWest([], { bun: true }, "1/3")).toBe(true);
    expect(readsDatesInTheWest([], { bun: true }, "2/3")).toBe(false);
  });

  test("Runs one whole lane when the release gates name it", () => {
    expect(takeLane([])).toBeNull();
    expect(takeLane(["src/example.test.ts"])).toBeNull();
    expect(takeLane(["--lane", "bun"])).toEqual({ bun: true, convex: false });
    expect(takeLane(["--lane", "convex"])).toEqual({ bun: false, convex: true });
    for (const wrong of [["--lane"], ["--lane", "vitest"], ["--lane", "bun", "src/a.test.ts"]]) {
      expect(() => takeLane(wrong)).toThrow("--lane bun or --lane convex");
    }
  });

  test("Keeps Playwright specs out of the Bun lane", () => {
    expect(BUN_PATH_IGNORES).toEqual([
      "--path-ignore-patterns=e2e/specs/**",
      "--path-ignore-patterns=e2e/public/**",
    ]);
    // The tests and the coverage run start Bun in one place.
    for (const path of [
      "config/test/run-target-neutral-tests.ts",
      "config/release/coverage-ratchet.ts",
    ]) {
      expect(readFileSync(path, "utf8")).toContain("runBunSuite({");
    }
  });

  test("Runs the tests on the staff clock and measures coverage on the hosted app's", () => {
    const workflow = readFileSync(".github/workflows/hosted-quality.yml", "utf8");
    const inherited = { CI: "1", PATH: "/usr/bin" };

    expect(STAFF_TIME_ZONE).toBe("Asia/Kolkata");
    expect(HOSTED_TIME_ZONE).toBe("UTC");
    expect(OTHER_TIME_ZONES).toContain(STAFF_TIME_ZONE);
    for (const zone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      expect(buildCoverageEnv({ ...inherited, TZ: zone })).toEqual({ ...inherited, TZ: "UTC" });
    }
    // A TZ set for the whole workflow would put both runs on the same clock.
    expect(workflow).not.toContain(" TZ:");
  });

  test("Repeats on another clock each file that can depend on it, and any without a record", () => {
    const records = parseClockReport(
      [
        { file: "a.test.ts", zones: { "America/New_York": [], "Asia/Kolkata": ["getDate"] } },
        { file: "b.test.ts", zones: { "America/New_York": [], "Asia/Kolkata": [] } },
        { file: "names.test.ts", zones: { "America/New_York": [], "Asia/Kolkata": [] } },
      ]
        .map((record) => `${JSON.stringify(record)}\n`)
        .join("")
    );
    const ran = ["a.test.ts", "b.test.ts", "names.test.ts", "silent.test.ts"];
    const readSource = (file: string) => (file === "names.test.ts" ? "process.env.TZ" : "");
    const chosen = (zone: string) => filesForZone({ ran, readSource, records, zone });

    expect(chosen("Asia/Kolkata")).toEqual(["a.test.ts", "names.test.ts", "silent.test.ts"]);
    expect(chosen("America/New_York")).toEqual(["names.test.ts", "silent.test.ts"]);
    // A zone that nobody watched is run in full.
    expect(chosen("Europe/London")).toEqual(ran);
  });

  test("Finds the code that reads the zone where the watcher cannot see it", () => {
    // The folder for passing files is a link on a Mac, and the files are named by where they really are.
    const root = realpathSync(mkdtempSync(join(tmpdir(), "citius-out-of-sight-")));
    try {
      const write = (file: string, text: string) => {
        mkdirSync(join(root, file, ".."), { recursive: true });
        writeFileSync(join(root, file), text);
      };
      write("src/lib/zone.ts", "export const zone = process.env.TZ;");
      write("convex/copy.js", 'import { serialize } from "bun:jsc";');
      write("src/lib/plain.ts", "export const HERTZ = 1;");
      // Tanzania in a list of countries, and the clock in the surroundings of a program.
      write("src/lib/countries.ts", 'export const CODES = { TZ: { dialCode: "+255" } };');
      write("src/lib/surroundings.ts", 'export const env = { TZ: "Asia/Kolkata" };');
      write("src/notes.md", "TZ");
      expect(filesOutOfSight(root).sort()).toEqual([
        join(root, "convex/copy.js"),
        join(root, "src/lib/surroundings.ts"),
        join(root, "src/lib/zone.ts"),
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("Reads every file from Bun's report, whatever its name", () => {
    expect(
      filesInReport(
        `<testsuite name="x" file="src/a.test.ts" tests="1"><testsuite name="in" file="src/a.test.ts">
        <testsuite name="y" file="src/[id]/b &amp; c.test.ts">`
      )
    ).toEqual(["src/a.test.ts", "src/[id]/b & c.test.ts"]);
  });

  test("Starts from the first timings when the last run left a file that Bun would refuse", () => {
    const root = mkdtempSync(join(tmpdir(), "citius-timings-"));
    try {
      const path = join(root, "node_modules/.cache/citius-tests/bun-timings.json");
      const first = JSON.parse(readFileSync("config/test/bun-timings.json", "utf8"));
      expect(timingArgs(root)).toEqual([`--timings=${path}`, "--update-timings"]);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(first);
      const kept = { files: { "a.test.ts": 12.5 }, version: 1 };
      writeFileSync(path, JSON.stringify(kept));
      timingArgs(root);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(kept);
      // Every part of a split run divides the files by the same timings, whatever was measured here.
      expect(timingArgs(root, "1/2")).toEqual([
        `--timings=${resolve(import.meta.dir, "bun-timings.json")}`,
        "--shard=1/2",
      ]);
      writeFileSync(path, '{"version":1,"fi');
      timingArgs(root);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(first);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("Serializes shared-process tests without triggering Bun's coverage finalizer hang", () => {
    const suite = readFileSync("config/test/bun-suite.ts", "utf8");
    // SAFETY: This test reads the repository-owned package JSON fixture.
    const packageJson = JSON.parse(readFileSync("package.json", "utf8"));

    expect(suite).toContain('const serial = "--max-concurrency=1"');
    // The coverage run is the one that goes without it.
    expect(suite).toMatch(COVERAGE_WITHOUT_LIMIT_PATTERN);
    expect(packageJson.scripts["test:bun"]).toContain("--max-concurrency=1");
  });

  test("Takes a third of a laptop's cores, and all of them in CI or at full speed", () => {
    expect(coreShare({}, 18)).toBe(6);
    expect(coreShare({}, 4)).toBe(2);
    expect(coreShare({ CI: "1" }, 4)).toBe(4);
    expect(coreShare({ CITIUS_FULL_SPEED: "1" }, 18)).toBe(18);
    expect(coreShare({ CITIUS_FULL_SPEED: "1", CITIUS_WORKERS_GRANTED: "4" }, 18)).toBe(4);
    expect(isFullSpeed({})).toBe(false);
  });

  test("Never starts more workers than fit in the memory there is, whatever was asked", () => {
    const lines: string[] = [];
    const count = (availableMb: number, env: NodeJS.ProcessEnv, platform = "linux") =>
      workersFor("bun", {
        availableMb,
        cpus: 18,
        env,
        platform,
        write: (line) => lines.push(line),
      });
    expect(count(64_000, {})).toBe(6);
    expect(count(64_000, { BUN_TEST_PARALLEL: "3" })).toBe(3);
    expect(count(64_000, { BUN_TEST_PARALLEL: "0" })).toBe(6);
    expect(lines).toEqual([]);

    expect(count(64_000, { BUN_TEST_PARALLEL: "18" })).toBe(18);
    expect(lines.at(-1)).toContain("18 bun workers were asked for, more than the 6");

    const full = { BUN_TEST_PARALLEL: "18", CITIUS_FULL_SPEED: "1" };
    expect(count(64_000, { ...full, BUN_TEST_PARALLEL: "99" })).toBe(18);
    expect(count(8192, full)).toBe(7);
    expect(lines.at(-1)).toContain("Short of memory: 7 of 18 bun workers");
    expect(count(8192, full, "darwin")).toBe(4);
    // Nothing is left over, and one still runs.
    expect(count(1000, full)).toBe(1);
    expect(count(64_000, { ...full, CITIUS_WORKERS_GRANTED: "2" })).toBe(2);
    expect(count(64_000, { ...full, CITIUS_MEMORY_GRANTED_MB: "1700" })).toBe(2);
    expect(needOf("bun", 7, "linux")).toBeLessThanOrEqual(memoryShare(full, 8192));
  });

  test("Lets only a few chosen files go without a turn", () => {
    expect(isFewTests(["config/test/clock-watch.test.ts"])).toBe(true);
    expect(isFewTests(["./config/test/clock-watch.test.ts", "-t", "notes"])).toBe(true);
    expect(isFewTests([import.meta.path])).toBe(true);
    expect(isFewTests(["config/test"])).toBe(true);
    for (const large of [[], ["src"], ["src", "convex"], ["-t", "one name in any file"]]) {
      expect(isFewTests(large), large.join(" ")).toBe(false);
    }
  });

  test("Splits one share between steps that run side by side, or lets them take turns", () => {
    const env = { CITIUS_FULL_SPEED: "1" };
    const on = { cpus: 8, env, platform: "linux" };
    const shares = splitShare(["types", "flows"], { ...on, availableMb: 12_000 });
    const granted = shares?.map((share) => ({
      cores: coreShare({ ...env, ...share }, 8),
      memory: memoryShare({ ...env, ...share }, 12_000),
    }));
    expect(granted?.map(({ cores }) => cores)).toEqual([4, 4]);
    expect(granted?.reduce((sum, { memory }) => sum + memory, 0)).toBeLessThanOrEqual(
      memoryShare(env, 12_000)
    );
    expect(splitShare(["types", "flows"], { ...on, availableMb: 6000 })).toBeNull();

    // Nobody works on a CI machine, so there each step keeps every core.
    const ci = { CI: "1" };
    const inCi = splitShare(["types", "flows"], {
      availableMb: 15_000,
      cpus: 4,
      env: ci,
      platform: "linux",
    });
    expect(inCi?.map((share) => coreShare({ ...ci, ...share }, 4))).toEqual([4, 4]);
  });

  test("Reads the memory left on Linux under the tightest limit around it", () => {
    const files = new Map([
      ["/proc/meminfo", "MemTotal: 25165824 kB\nMemFree: 1048576 kB\nMemAvailable: 16777216 kB\n"],
      ["/proc/self/cgroup", "0::/outer/inner\n"],
      ["/sys/fs/cgroup/outer/inner/memory.current", "1073741824\n"],
      ["/sys/fs/cgroup/outer/inner/memory.max", "max\n"],
      ["/sys/fs/cgroup/outer/memory.current", "3221225472\n"],
      ["/sys/fs/cgroup/outer/memory.max", "8589934592\n"],
      ["/sys/fs/cgroup/outer/memory.stat", "anon 5\ninactive_file 1073741824\n"],
    ]);
    const read = (path: string) => files.get(path) ?? null;
    expect(availableOnLinux(read)).toBe(6144);
    expect(availableOnLinux((path) => (path === "/proc/meminfo" ? read(path) : null))).toBe(16_384);
    const older = new Map([
      ...files,
      ["/proc/self/cgroup", "9:name=systemd:/\n4:cpu,memory:/job\n"],
      ["/sys/fs/cgroup/memory/job/memory.limit_in_bytes", "4294967296\n"],
      ["/sys/fs/cgroup/memory/job/memory.stat", "total_inactive_file 0\n"],
      ["/sys/fs/cgroup/memory/job/memory.usage_in_bytes", "1073741824\n"],
      ["/sys/fs/cgroup/memory/memory.limit_in_bytes", "9223372036854771712\n"],
      ["/sys/fs/cgroup/memory/memory.usage_in_bytes", "1073741824\n"],
    ]);
    expect(availableOnLinux((path) => older.get(path) ?? null)).toBe(3072);
    expect(availableOnLinux(() => null)).toBeNull();
  });

  test("Reads the memory left on a Mac without counting kept files as used", () => {
    const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               20480.
Pages active:                            400000.
Pages inactive:                          390000.
Pages wired down:                        131072.
Pages purgeable:                          16384.
File-backed pages:                       300000.
Anonymous pages:                         540672.
Pages stored in compressor:              900000.
Pages occupied by compressor:            196608.
`;
    // 24 GB, less 8 GB of programs, 2 GB wired down and 3 GB compressed.
    expect(availableOnMac(vmStat, "", 24_576)).toBe(11_264);
    const pressure = "The system has 25769803776\nSystem-wide memory free percentage: 40%\n";
    expect(availableOnMac(vmStat, pressure, 24_576)).toBeCloseTo(9830.4);
    expect(availableOnMac("nothing known", pressure, 24_576)).toBeNull();
  });

  test("Gives every command that runs tests a turn, a new one too", () => {
    const root = resolve(import.meta.dir, "../..");
    const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    // One starts two of the others, two only read files. The plain Playwright ones press a site that is already up.
    const withoutTurn = ["test:local", "test:map", "test:timings"];
    const commands = Object.entries<string>(scripts).filter(
      ([name, command]) =>
        name.startsWith("test") && !(withoutTurn.includes(name) || PRESSES_A_TARGET.test(command))
    );
    expect(commands.map(([name]) => name)).toContain("test:crm-flows");
    for (const [name, command] of commands) {
      const [file = ""] = OWN_SCRIPT.exec(command) ?? [];
      const source = file ? readFileSync(join(root, file), "utf8") : command;
      expect(source, name).toMatch(TAKES_TURN);
    }
  });

  test("Never writes the kept records beside another check", () => {
    const root = resolve(import.meta.dir, "../..");
    const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    for (const name of ["test:backend-records", "test:screen-records"]) {
      const [setting = "", value] = scripts[name].split(" ")[0].split("=");
      expect(writesRecords({ [setting]: value }), name).toBe(true);
    }
    expect(writesRecords({})).toBe(false);
  });

  test("Lets one full run go at a time, whichever checkout it is in", async () => {
    const folder = mkdtempSync(join(tmpdir(), "citius-turn-"));
    const path = join(folder, "turn.lock");
    const lines: string[] = [];
    const write = (line: string) => {
      lines.push(line);
    };
    try {
      const first = await waitForTurn({ env: {}, path, write });
      const order: string[] = [];
      const second = waitForTurn({ env: {}, path, write }).then((giveBack) => {
        order.push("second");
        return giveBack;
      });
      await waitUntil(() => lines.length === 1);
      expect(lines[0]).toContain(`process ${process.pid} in ${process.cwd()}`);
      expect(lines[0]).toContain(`kill -9 $(lsof -t ${path})`);

      // A few chosen tests do not wait, and take one worker beside a check of someone else.
      const aside: NodeJS.ProcessEnv = { BUN_TEST_PARALLEL: "8", CITIUS_FULL_SPEED: "1" };
      await stepAside({ env: aside, path, write: () => undefined });
      expect(workersFor("bun", { availableMb: 64_000, cpus: 18, env: aside })).toBe(1);

      // CI runs alone, and a check started by the one that has the turn goes on.
      await waitForTurn({ env: { CI: "1" }, path, write });
      await waitForTurn({ env: { [TURN_VARIABLE]: "1" }, path, write });

      order.push("first ends");
      first();
      (await second)();
      expect(order).toEqual(["first ends", "second"]);
      expect(await isTurnTaken(path)).toBe(false);
      expect(lines).toHaveLength(1);
    } finally {
      rmSync(folder, { force: true, recursive: true });
    }
  }, 30_000);

  test(
    "Keeps the turn while anything a killed check started still runs, and says so",
    async () => {
      const folder = mkdtempSync(join(tmpdir(), "citius-killed-"));
      const path = join(folder, "turn.lock");
      const step = join(folder, "step");
      try {
        writeFileSync(`${step}.sh`, `echo $$ > ${step}; exec sleep 60`);
        // The check starts a shell, which starts a step of its own, as `bun run` does.
        writeFileSync(
          join(folder, "check.ts"),
          `import { spawn } from "node:child_process";
import { waitForTurn } from ${JSON.stringify(resolve(import.meta.dir, "run-share.ts"))};
import { turnInput } from ${JSON.stringify(resolve(import.meta.dir, "turn.ts"))};
await waitForTurn({ env: {}, path: ${JSON.stringify(path)} });
spawn("sh", ["-c", "sh ${step}.sh; true"], { stdio: [turnInput(), "ignore", "ignore"] });`
        );
        const check = spawn(process.execPath, [join(folder, "check.ts")], { stdio: "ignore" });
        await waitUntil(() => existsSync(step) && readFileSync(step, "utf8").endsWith("\n"));
        check.kill("SIGKILL");
        await once(check, "exit");
        expect(await isTurnTaken(path)).toBe(true);

        const lines: string[] = [];
        const next = waitForTurn({ env: {}, path, write: (line) => lines.push(line) });
        await waitUntil(() => lines.length === 1);
        expect(lines[0]).toContain("was stopped, but what it started still runs");
        process.kill(Number(readFileSync(step, "utf8")));
        (await next)();
      } finally {
        rmSync(folder, { force: true, recursive: true });
      }
    },
    CHILD_TEST_TIMEOUT_MS
  );

  test("Takes turns in one place, whatever a shell calls its home and its folder for passing files", async () => {
    const code = `import { TURN_FILE } from ${JSON.stringify(resolve(import.meta.dir, "turn.ts"))}; console.log(TURN_FILE)`;
    const { stdout } = await runChild(process.execPath, ["-e", code], {
      env: { ...process.env, HOME: "/elsewhere", TMPDIR: "/somewhere", TZ: "Asia/Kolkata" },
    });
    expect(stdout.trim()).toBe(TURN_FILE);
  });
});
