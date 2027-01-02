import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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
import { dirname, join, resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { DELETE_OWNERS, WRITE_GUARDS } from "../../tools/oxlint/citius/owners";
import {
  CORRECT_CODE,
  KNOWN_ESCAPES,
  PAST_FAULTS,
  REFUSED_THOUGH_CORRECT,
  type Sample,
  WORKAROUNDS,
} from "./samples";

/**
 * Runs the real Oxlint with the real plugin on a small made-up project: past faults of this one, the
 * ways a hurried worker would get around a guard, and correct code that must stay silent.
 */
const ROOT = resolve(import.meta.dir, "../..");
const RULES = [
  "bounded-text",
  "calendar-dates",
  "convex-runtime",
  "dead-look",
  "jumpy-press",
  "linked-identities",
  "one-owner-writes",
  "own-container",
  "press-when-off",
  "query-clock",
  "row-currency",
  "silent-failure",
  "trip-end",
  "unknown-color",
];
const GUARD_NAME = /See docs\/agents\/guards\.md, `([a-z-]+)`\.$/;
/** The same two reads, on one line and on two. A count must not move when a line is broken. */
const ONE_LINE = {
  code: "export const day = (at: Date) => [at.getDate(), at.getMonth()];",
  path: "src/lib/portal/oneLine.ts",
};
const TWO_LINES = {
  code: "export const day = (at: Date) => [\n  at.getDate(),\n  at.getMonth(),\n];",
  path: "src/lib/portal/twoLines.ts",
};
const all = {
  "one line": ONE_LINE,
  "two lines": TWO_LINES,
  ...PAST_FAULTS,
  ...WORKAROUNDS,
  ...CORRECT_CODE,
  ...KNOWN_ESCAPES,
  ...REFUSED_THOUGH_CORRECT,
};
const messages = new Map<string, string[]>();
let project = "";

function write(path: string, text: string) {
  mkdirSync(dirname(join(project, path)), { recursive: true });
  writeFileSync(join(project, path), text);
}

function pathOf(name: string, { path }: Sample) {
  return path ?? `convex/crm/${name.replaceAll(/[^a-zA-Z]+/g, "_")}.ts`;
}

beforeAll(async () => {
  project = realpathSync(mkdtempSync(join(tmpdir(), "citius-guards-")));
  for (const [name, sample] of Object.entries(all)) {
    write(pathOf(name, sample), sample.code);
    for (const [path, text] of Object.entries(sample.beside ?? {})) {
      write(path, text);
    }
  }
  // `jumpy-press` and `press-when-off` ask which Tailwind a project has.
  write("package.json", JSON.stringify({ devDependencies: { tailwindcss: "4.3.5" } }));
  const plugin = join(ROOT, "tools/oxlint/citius/index.ts");
  const rules = Object.fromEntries(RULES.map((rule) => [`citius/${rule}`, "error"]));
  const settings = {
    categories: { correctness: "off" },
    jsPlugins: [{ name: "citius", specifier: plugin }],
    rules,
  };
  write(".oxlintrc.json", JSON.stringify(settings));
  const result = await runChild(
    process.execPath,
    [join(ROOT, "node_modules/oxlint/bin/oxlint"), "-c", ".oxlintrc.json", "--format", "json", "."],
    { cwd: project, env: { ...process.env, CITIUS_GUARDS: "all" } }
  );
  const report = JSON.parse(result.stdout);
  // A piece that was never read would look like a silent one.
  expect(report.number_of_files).toBeGreaterThanOrEqual(Object.keys(all).length);
  for (const { filename, message } of report.diagnostics) {
    messages.set(filename, [...(messages.get(filename) ?? []), message]);
  }
}, CHILD_TEST_TIMEOUT_MS);

afterAll(() => rmSync(project, { force: true, recursive: true }));

function heard(name: string, sample: Sample) {
  return messages.get(pathOf(name, sample)) ?? [];
}

describe("Guards stop the faults this project has had", () => {
  test.each(Object.entries({ ...PAST_FAULTS, ...WORKAROUNDS }))("%s", (name, sample) => {
    const said = heard(name, sample);
    expect(said.map((message) => GUARD_NAME.exec(message)?.[1])).toContain(sample.guard);
    if (sample.names) {
      expect(said.join("\n")).toContain(sample.names);
    }
    if (sample.neverSays) {
      expect(said.join("\n")).not.toContain(sample.neverSays);
    }
  });
});

describe("Guards stay silent on correct code", () => {
  test.each(Object.entries(CORRECT_CODE))("%s", (name, sample) => {
    expect(heard(name, sample)).toEqual([]);
  });
});

describe("What is refused although it can be right, each with a short way round", () => {
  test.each(Object.entries(REFUSED_THOUGH_CORRECT))("%s", (name, sample) => {
    const said = heard(name, sample).map((message) => GUARD_NAME.exec(message)?.[1]);
    expect(said).toContain(sample.guard);
    expect(sample.instead.length).toBeGreaterThan(0);
  });
});

describe("What still gets past, so that nobody relies on it", () => {
  test.each(Object.entries(KNOWN_ESCAPES))("%s", (name, sample) => {
    expect(heard(name, sample)).toEqual([]);
  });
});

test("Breaking a line in two does not change how many hits it has", () => {
  expect(heard("one line", ONE_LINE)).toHaveLength(2);
  expect(heard("two lines", TWO_LINES)).toHaveLength(2);
});

const REGISTERED = /^(?:seen|internal)?(?:Mutation|Query|Action|mutation|query|action)$/;

/** Why a caller in another file could not do as it is told, or null when it can. */
function callProblem({ file, name }: { file: string; name: string }) {
  const [root, ...path] = name.split(".");
  const isReference = path.length > 0;
  const own = path.at(-1) ?? name;
  if (isReference && `convex/${path.slice(0, -1).join("/")}.ts` !== file) {
    return "is not in the file the message names";
  }
  const code = existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf8") : "";
  const [, made, asConst] =
    new RegExp(
      `^export (?:(async function|function) ${own}\\b|const ${own} = (\\w+|\\())`,
      "m"
    ).exec(code) ?? [];
  if (!(made || asConst)) {
    return "is not exported from the file the message names";
  }
  const isRegistered = REGISTERED.test(asConst ?? "");
  if (isReference) {
    const isInternal = asConst?.startsWith("internal") ?? false;
    return isRegistered && isInternal === (root === "internal") ? null : "has another reference";
  }
  return isRegistered ? "is registered with Convex and has to be named by its reference" : null;
}

const INSTEAD = [
  ...WRITE_GUARDS.map((guard) => ({ ...guard, of: guard.id })),
  ...[...DELETE_OWNERS].map(([table, owner]) => ({ ...owner, of: `delete ${table}` })),
];

test("Every function a guard tells somebody to call can be called from the file it names", () => {
  const problems = INSTEAD.flatMap(({ calls, of, owner }) =>
    calls.flatMap(({ file = owner, name }) => {
      const problem = callProblem({ file, name });
      return problem ? [`${of}: ${name} ${problem} (${file})`] : [];
    })
  );
  expect(problems).toEqual([]);
});

test("A function that is not there, not exported or only Convex can call is noticed", () => {
  const decision = "convex/crm/expenseDecision.ts";
  const staff = "convex/crm/staff.ts";
  const wrong = [
    { file: decision, name: "setExpensePaidBack" },
    { file: decision, name: "decisionPatch" },
    { file: staff, name: "linkAuthUserId" },
    { file: staff, name: "api.crm.staff.linkAuthUserId" },
    { file: decision, name: "internal.crm.staff.linkAuthUserId" },
  ];
  expect(wrong.map((call) => callProblem(call) !== null)).toEqual(wrong.map(() => true));
});

const FUNCTION_NAME = /\b[a-z]+[A-Z]\w*\b/;
test("Every guard says what to call, and names no function in passing", () => {
  for (const { also = "", calls, of } of INSTEAD) {
    expect([of, calls.length > 0 || also.length > 40]).toEqual([of, true]);
    const prose = [also, ...calls.map(({ when }) => when)].join(" ");
    expect([of, FUNCTION_NAME.exec(prose)?.[0]]).toEqual([of, undefined]);
  }
});
