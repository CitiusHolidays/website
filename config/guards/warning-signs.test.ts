import { describe, expect, test } from "bun:test";
import type { ChangedFile } from "./review-needed";
import { testsChangedWithCode, weakerChecks } from "./warning-signs";

const LIST = "tools/oxlint/citius/allowances.json";
const OPENS = "//";

function edit(path: string, before: string, after: string): ChangedFile {
  const [old, next] = [before.split("\n"), after.split("\n")];
  return {
    added: next.filter((line) => !old.includes(line)),
    contents: () => ({ after, before }),
    path,
    removed: old.filter((line) => !next.includes(line)),
    status: "changed",
  };
}
const list = (count: number, more: Record<string, { count: number; reason: string }> = {}) =>
  JSON.stringify({ "utc-day": { "a.ts": { count, reason: "Old." }, ...more } }, null, 2);

describe("Checks switched off and lists raised", () => {
  test.each([
    ["a lint rule", "src/a.ts", `${OPENS} biome-ignore lint/style/x: later`],
    ["a type check", "src/a.ts", `${OPENS} @ts-expect-error`],
    ["a rule inside a page", "src/a.tsx", "{/* react-doctor-disable-next-line x */}"],
    ["a test", "src/a.test.ts", 'test.skip("one", () => {});'],
    ["all tests but one", "src/a.test.ts", 'describe.only("one", () => {});'],
  ])("sees %s switched off", (_what, path, line) => {
    expect(weakerChecks([edit(path, "a;", `a;\n${line}`)])).toEqual([path]);
    expect(weakerChecks([edit(path, `a;\n${line}`, "a;")])).toEqual([]);
  });

  test("leaves out rules about speed, which say nothing about a wrong result", () => {
    const line = `${OPENS} biome-ignore lint/performance/noAwaitInLoops: one at a time.`;
    expect(weakerChecks([edit("src/a.ts", "a;", `a;\n${line}`)])).toEqual([]);
  });

  test("does not count one that only moved, or words in a text", () => {
    const line = `${OPENS} biome-ignore lint/style/x: later`;
    const moved = [edit("src/a.ts", line, "a;"), edit("src/b.ts", "b;", `  ${line}`)];
    expect(weakerChecks(moved)).toEqual([]);
    expect(weakerChecks([edit("src/a.ts", "a;", `const text = "${line}";`)])).toEqual([]);
  });

  test("sees a count that rose and an entry that is new, also when another fell", () => {
    expect(weakerChecks([edit(LIST, list(1), list(2))])).toEqual([LIST]);
    const other = { "b.ts": { count: 1, reason: "Old." } };
    expect(weakerChecks([edit(LIST, list(3), list(1, other))])).toEqual([LIST]);
  });

  test("stays quiet when a list falls or only a reason changes", () => {
    expect(weakerChecks([edit(LIST, list(2), list(1))])).toEqual([]);
    expect(weakerChecks([edit(LIST, list(1), list(1).replace("Old.", "New."))])).toEqual([]);
  });

  test("reads the lists that are code or hold names", () => {
    const gaps = (count: number) =>
      `// Meant.\nexport const KNOWN_GAPS: Gap[] = [{ count: ${count}, gap: "x", why: "y" }];`;
    const path = "src/components/portal/actionParity/knownGaps.ts";
    expect(weakerChecks([edit(path, gaps(1), gaps(2))])).toEqual([path]);
    const ignored = (files: string[]) =>
      JSON.stringify({ ignore: { overrides: [{ files, rules: ["r"] }] } });
    const doctor = "doctor.config.json";
    expect(weakerChecks([edit(doctor, ignored(["a"]), ignored(["b", "a"]))])).toEqual([doctor]);
    expect(weakerChecks([edit(doctor, ignored(["a", "b"]), ignored(["b"]))])).toEqual([]);
  });

  test("names a list it cannot read", () => {
    const unread = { ...edit(LIST, list(1), list(1)), contents: undefined };
    expect(weakerChecks([unread])).toEqual([LIST]);
  });
});

describe("Old tests changed together with the code they guard", () => {
  const OLD = 'import { add } from "./add";\ntest("one", () => { expect(add(1)).toBe(2); });\n';
  const weaker = edit("src/lib/sum.test.ts", OLD, OLD.replace("toBe(2)", "toBe(3)"));
  const code = edit("src/lib/add.ts", "a;", "b;");

  test("by what the test imports, by its name and by the function it calls", () => {
    expect(testsChangedWithCode([weaker, code])).toEqual(["src/lib/sum.test.ts with add.ts"]);
    const twin = { ...weaker, path: "src/lib/total.test.ts" };
    expect(testsChangedWithCode([twin, edit("src/lib/total.ts", "a;", "b;")])).toHaveLength(1);
    const call = 'test("one", () => { run(api.crm.orders.save, 1); });\n';
    const server = edit("convex/x.convex.integration.ts", call, call.replace("1", "2"));
    expect(testsChangedWithCode([server, edit("convex/crm/orders.ts", "a;", "b;")])).toHaveLength(
      1
    );
    const alias = OLD.replace("./add", "@/lib/add");
    const far = edit("src/app/far.test.ts", alias, alias.replace("toBe(2)", "toBe(3)"));
    expect(testsChangedWithCode([far, code])).toHaveLength(1);
  });

  test("and when the test is deleted", () => {
    const gone = { ...weaker, path: "src/lib/add.test.ts", status: "deleted" as const };
    expect(testsChangedWithCode([gone, code])).toHaveLength(1);
  });

  test("but not for an added test, other code, or a test changed alone", () => {
    const more = edit("src/lib/sum.test.ts", OLD, `${OLD}test("two", () => {});\n`);
    expect(testsChangedWithCode([more, code])).toEqual([]);
    expect(testsChangedWithCode([weaker, edit("src/lib/other.ts", "a;", "b;")])).toEqual([]);
    expect(testsChangedWithCode([weaker])).toEqual([]);
  });
});
