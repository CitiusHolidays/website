import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isRuntimeString } from "../../src/lib/runtimeValues";
import { formatCliHelp, parseCliArguments } from "../commands/cli";
import { runBunSuite } from "../test/bun-suite";
import { FULL_SPEED_OPTION, takeShare, waitForTurn } from "../test/run-share";

interface CoverageCounter {
  covered: number;
  found: number;
  /** Null when the file has nothing of this kind to execute (found is 0). */
  percent: number | null;
}

export interface FileCoverage {
  functions: CoverageCounter;
  lines: CoverageCounter;
}

interface CoverageFilePolicy {
  functionsMinimumPercent: number;
  linesMinimumPercent: number;
  path: string;
  risk: string;
}

interface BranchContract {
  requiredTestNames: string[];
  risk: string;
  testFile: string;
}

interface CoveragePolicy {
  branchContracts?: BranchContract[];
  excludedPatterns?: string[];
  files: CoverageFilePolicy[];
  schemaVersion?: number;
}

const COVERAGE_CLI = {
  command: "bun run coverage:check --",
  description:
    "Run isolated Bun coverage and enforce the reviewed high-risk line/function/branch-contract ratchet.",
  options: [
    {
      description: "Evaluate existing LCOV files, separated by commas, instead of running tests",
      name: "lcov",
      type: "string",
    },
    FULL_SPEED_OPTION,
  ],
} as const;

function percent(covered: number, found: number, label: string) {
  if (!(Number.isInteger(found) && Number.isInteger(covered)) || covered < 0 || covered > found) {
    throw new Error(`${label} has invalid covered/found counts`);
  }
  // Bun 1.4.4 writes a record for every loaded file, including modules with no functions
  // (FNF:0), such as convex/_generated/api.js. That is "nothing to cover", not a broken record.
  // compareCoverage still fails closed when a ratcheted file reports a zero denominator.
  if (found === 0) {
    return null;
  }
  return Number(((covered / found) * 100).toFixed(2));
}

export function parseLcov(value: string): Record<string, FileCoverage> {
  const result: Record<string, FileCoverage> = {};
  let path: string | null = null;
  let functionsFound: number | null = null;
  let functionsHit: number | null = null;
  let linesFound: number | null = null;
  let linesHit: number | null = null;

  const finishRecord = () => {
    if (!path) {
      if (
        functionsFound !== null ||
        functionsHit !== null ||
        linesFound !== null ||
        linesHit !== null
      ) {
        throw new Error("LCOV record contains counters before SF");
      }
      return;
    }
    if (
      functionsFound === null ||
      functionsHit === null ||
      linesFound === null ||
      linesHit === null
    ) {
      throw new Error(`LCOV record for ${path} is incomplete`);
    }
    result[path] = {
      functions: {
        covered: functionsHit,
        found: functionsFound,
        percent: percent(functionsHit, functionsFound, `${path} functions`),
      },
      lines: {
        covered: linesHit,
        found: linesFound,
        percent: percent(linesHit, linesFound, `${path} lines`),
      },
    };
    path = null;
    functionsFound = null;
    functionsHit = null;
    linesFound = null;
    linesHit = null;
  };

  for (const line of value.split("\n")) {
    if (line.startsWith("SF:")) {
      if (path) {
        throw new Error(`LCOV record for ${path} is missing end_of_record`);
      }
      path = line.slice(3);
    } else if (line.startsWith("FNF:")) {
      functionsFound = Number(line.slice(4));
    } else if (line.startsWith("FNH:")) {
      functionsHit = Number(line.slice(4));
    } else if (line.startsWith("LF:")) {
      linesFound = Number(line.slice(3));
    } else if (line.startsWith("LH:")) {
      linesHit = Number(line.slice(3));
    } else if (line === "end_of_record") {
      finishRecord();
    }
  }
  if (path || functionsFound !== null || linesFound !== null) {
    finishRecord();
  }
  return Object.fromEntries(
    Object.entries(result).sort(([left], [right]) => left.localeCompare(right))
  );
}

interface CoverageRecord {
  coverage: FileCoverage;
  lines: Map<number, boolean>;
}

function readLcovLines(value: string) {
  const lines = new Map<string, Map<number, boolean>>();
  let current = new Map<number, boolean>();
  for (const line of value.split("\n")) {
    if (line.startsWith("SF:")) {
      current = new Map();
      lines.set(line.slice(3), current);
    } else if (line.startsWith("DA:")) {
      const [number = 0, hits = 0] = line.slice(3).split(",").map(Number);
      current.set(number, hits > 0);
    }
  }
  return lines;
}

/**
 * Joins the reports of runs that each ran a part of the tests. A line counts when any part ran it. Bun doesn't say which
 * functions ran, only how many, so the best single part counts: never more than the whole run would show.
 */
export function joinCoverage(reports: readonly string[]): Record<string, FileCoverage> {
  const joined = new Map<string, CoverageRecord>();
  for (const report of reports) {
    const lines = readLcovLines(report);
    for (const [path, coverage] of Object.entries(parseLcov(report))) {
      const ran = lines.get(path) ?? new Map<number, boolean>();
      const before = joined.get(path);
      if (!before) {
        joined.set(path, { coverage, lines: ran });
        continue;
      }
      for (const [number, isRun] of ran) {
        before.lines.set(number, isRun || before.lines.get(number) === true);
      }
      if (coverage.functions.covered > before.coverage.functions.covered) {
        before.coverage = { ...before.coverage, functions: coverage.functions };
      }
    }
  }
  return Object.fromEntries(
    [...joined].map(([path, { coverage, lines }]) => {
      const covered = [...lines.values()].filter(Boolean).length;
      const counted = { covered, found: lines.size, percent: percent(covered, lines.size, path) };
      return [
        path,
        { functions: coverage.functions, lines: reports.length > 1 ? counted : coverage.lines },
      ];
    })
  );
}

export function compareCoverage(
  policy: Pick<CoveragePolicy, "files">,
  coverage: Record<string, FileCoverage>
) {
  const findings: string[] = [];
  for (const expected of policy.files) {
    const actual = coverage[expected.path];
    if (!actual) {
      findings.push(`${expected.risk}: ${expected.path} is missing from LCOV`);
      continue;
    }
    for (const [kind, counter, minimum] of [
      ["lines", actual.lines, expected.linesMinimumPercent],
      ["functions", actual.functions, expected.functionsMinimumPercent],
    ] as const) {
      if (counter.percent === null) {
        findings.push(`${expected.risk}: ${expected.path} has a zero ${kind} coverage denominator`);
      } else if (counter.percent < minimum) {
        findings.push(
          `${expected.risk}: ${expected.path} ${kind} ${counter.percent}% is below ${minimum}%`
        );
      }
    }
  }
  return findings;
}

function readPolicy(path: string): CoveragePolicy {
  // SAFETY: validateCoveragePolicy immediately checks every field read from this owned JSON policy.
  const value = JSON.parse(readFileSync(path, "utf8")) as CoveragePolicy;
  if (
    value.schemaVersion !== 1 ||
    !Array.isArray(value.files) ||
    value.files.length === 0 ||
    !Array.isArray(value.branchContracts) ||
    value.branchContracts.length === 0 ||
    !Array.isArray(value.excludedPatterns)
  ) {
    throw new Error("Coverage policy is malformed");
  }
  return value;
}

function verifyBranchContracts(root: string, contracts: BranchContract[]) {
  const findings: string[] = [];
  let covered = 0;
  let total = 0;
  for (const contract of contracts) {
    const source = readFileSync(resolve(root, contract.testFile), "utf8");
    for (const name of contract.requiredTestNames) {
      total += 1;
      const doubleQuoted = `test(${JSON.stringify(name)}`;
      const singleQuoted = `test('${name.replaceAll("'", "\\'")}'`;
      if (source.includes(doubleQuoted) || source.includes(singleQuoted)) {
        covered += 1;
      } else {
        findings.push(
          `${contract.risk}: missing executed branch contract ${contract.testFile} :: ${name}`
        );
      }
    }
  }
  return { covered, findings, mode: "executed-contracts" as const, total };
}

/** Child environment for coverage: always the hosted app's UTC clock, whatever the caller set. */
export function buildCoverageEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, TZ: "UTC" };
}

function runCoverage(root: string, lcovPath: string) {
  const started = performance.now();
  const status = runBunSuite({
    coverageDir: dirname(lcovPath),
    env: buildCoverageEnv(process.env),
    root,
    // The Tests gate repeats these on the staff clock. Coverage needs only the hosted app's.
    zones: [],
  });
  if (status !== 0) {
    throw new Error(`Coverage test suite failed with exit ${status}`);
  }
  return Number((performance.now() - started).toFixed(2));
}

if (import.meta.main) {
  try {
    const parsed = parseCliArguments(process.argv.slice(2), COVERAGE_CLI);
    if (parsed.help) {
      console.log(formatCliHelp(COVERAGE_CLI));
    } else {
      const root = resolve(import.meta.dir, "../..");
      const policy = readPolicy(resolve(import.meta.dir, "coverage-risk-policy.json"));
      const lcovPath = isRuntimeString(parsed.values.lcov)
        ? resolve(root, parsed.values.lcov)
        : resolve(root, "coverage/lcov.info");
      if (!isRuntimeString(parsed.values.lcov)) {
        takeShare(Boolean(parsed.values["full-speed"]));
        await waitForTurn();
      }
      const durationMs = isRuntimeString(parsed.values.lcov) ? null : runCoverage(root, lcovPath);
      const reports = isRuntimeString(parsed.values.lcov)
        ? parsed.values.lcov.split(",").map((path) => resolve(root, path))
        : [lcovPath];
      const coverage = joinCoverage(reports.map((path) => readFileSync(path, "utf8")));
      const findings = compareCoverage(policy, coverage);
      const branches = verifyBranchContracts(root, policy.branchContracts ?? []);
      findings.push(...branches.findings);
      const selectedCoverage = Object.fromEntries(
        policy.files.map((entry) => [entry.path, coverage[entry.path] ?? null])
      );
      const summary = {
        branches: { covered: branches.covered, mode: branches.mode, total: branches.total },
        durationMs,
        excludedPatterns: policy.excludedPatterns,
        files: selectedCoverage,
        schemaVersion: 1,
      };
      const summaryPath = resolve(root, "coverage/coverage-summary.json");
      mkdirSync(dirname(summaryPath), { recursive: true });
      writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
      if (findings.length > 0) {
        throw new Error(
          `Coverage ratchet failed:\n${findings.map((finding) => `- ${finding}`).join("\n")}`
        );
      }
      console.log(
        `Coverage ratchet passed: ${policy.files.length} high-risk files and ${branches.covered}/${branches.total} branch contracts.`
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Coverage ratchet failed");
    process.exitCode = 1;
  }
}
