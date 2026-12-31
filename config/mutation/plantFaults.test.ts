import { afterEach, describe, expect, test } from "bun:test";
import ts from "typescript";
import { linesInDiff } from "./changedLines";
import { plantFaults } from "./plantFaults";
import { switchOn } from "./switchOn";

const SOURCE = `import type { Row } from "./row";
export function mayDelete(row, people) {
  if (row.paid > 0 && !row.open) {
    throw new Error("Paid");
  }
  row.log("deleted");
  return people.filter((one) => one.active).some((one) => one.id === row.owner) ? true : false;
}
export const label = (name) => "Hello " + name;
`;
const everyLine = new Set(SOURCE.split("\n").map((_, index) => index + 1));

interface Row {
  log: (message: string) => void;
  open: boolean;
  owner: number;
  paid: number;
}
type MayDelete = (row: Row, people: { active: boolean; id: number }[]) => boolean;

interface Exported {
  mayDelete?: MayDelete;
}

/** Runs the planted source with one fault on. */
function mayDeleteWith(fault: number, planted: string) {
  const reached = switchOn(fault);
  const code = ts.transpile(planted, { module: ts.ModuleKind.CommonJS });
  const exported: Exported = {};
  new Function("exports", code)(exported);
  const answer = (row: Partial<Row>) => {
    const said: string[] = [];
    const whole = {
      log: (word: string) => said.push(word),
      open: false,
      owner: 1,
      paid: 0,
      ...row,
    };
    const people = [
      { active: true, id: 1 },
      { active: false, id: 2 },
    ];
    try {
      return `${exported.mayDelete?.(whole, people)} ${said}`;
    } catch {
      return "refused";
    }
  };
  return { answers: [{}, { owner: 2 }, { paid: 1 }, { open: true, paid: 1 }].map(answer), reached };
}

afterEach(() => {
  globalThis.__fault = undefined;
});

describe("Planted faults", () => {
  const { faults, source } = plantFaults("made-up.ts", SOURCE, everyLine, 1);

  test("Change nothing while none is switched on", () => {
    expect(mayDeleteWith(0, source).answers).toEqual([
      "true deleted",
      "false deleted",
      "refused",
      "true deleted",
    ]);
  });

  test("Each changes what the code does, one at a time", () => {
    const right = mayDeleteWith(0, source).answers;
    const silent = faults.filter(
      ({ id }) => JSON.stringify(mayDeleteWith(id, source).answers) === JSON.stringify(right)
    );
    expect(faults.length).toBeGreaterThan(10);
    // "every" for "some" is the same thing in a list of one.
    expect(silent.map(({ what }) => what)).toEqual(['"some" became "every"']);
  });

  test("Say which of them a run met", () => {
    expect(mayDeleteWith(0, source).reached.size).toBe(faults.length);
  });

  test("Are planted on the changed lines only, and never in text", () => {
    expect(plantFaults("made-up.ts", SOURCE, new Set([6]), 40).faults).toEqual([
      { id: 40, line: 6, what: "the call was left out" },
    ]);
    expect(plantFaults("made-up.ts", SOURCE, new Set([9]), 1)).toEqual({
      faults: [],
      source: SOURCE,
    });
  });
});

test("The changed lines are read from a diff, for product files only", () => {
  const diff = [
    "--- a/convex/crm/leave.ts",
    "+++ b/convex/crm/leave.ts",
    "@@ -3 +3,2 @@ function a() {",
    "@@ -9,2 +10,0 @@",
    "@@ -20 +19 @@",
    "+++ b/convex/crm/leave.test.ts",
    "@@ -1 +1 @@",
    "+++ b/docs/A.md",
    "@@ -1 +1 @@",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
  ].join("\n");
  expect([...linesInDiff(diff)]).toEqual([["convex/crm/leave.ts", new Set([3, 4, 19])]]);
});
