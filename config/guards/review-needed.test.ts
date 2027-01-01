import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { type ChangedFile, GOES_WITHOUT, RISKS, readDiff, reviewAnswer } from "./review-needed";

/** Every file that decides what is checked, or how strictly. */
const LOCKED =
  /^(?:\.github|\.husky|\.claude\/hooks|tools|config)\/|baseline|ratchet|allowances|budgets|coverage-risk-policy|(?:^|\/)(?:biome\.jsonc?|oxlint\.config\.ts|knip\.jsonc|doctor\.config\.json|lint-staged\.config\.mjs|eslint\.config\.\w+|\.prettierrc|tsconfig\.json|playwright\.config\.ts|vitest\.\S+\.mts|\.madgerc|\.gitignore|package\.json)$/;

function file(path: string, added: string[] = ["a"], more: Partial<ChangedFile> = {}): ChangedFile {
  return { added, path, removed: [], status: "changed", ...more };
}
const PAGE_ROW = /^\| (.+) \| `(.+)` \|$/gm;
const SPACES = /\s+/g;
const needed = (...files: ChangedFile[]) => reviewAnswer(files).needed;

describe("A second reader is always needed", () => {
  test.each([
    ["money", "convex/crm/invoiceCommands.ts"],
    ["money on a screen", "src/components/portal/paymentLinks/PaymentLinkRow.tsx"],
    ["messages", "convex/lib/bookingEmailContent.ts"],
    ["consent", "src/components/portal/travellerApp/parts/invites/inviteWords.ts"],
    ["sign-in", "convex/auth.ts"],
    ["roles", "src/lib/portal/rolePermissions.js"],
    ["deletion", "convex/lib/accountErasure.ts"],
    ["retention", "convex/crm/lib/retentionSchedule.ts"],
    ["the data's shape", "convex/schema.ts"],
    ["a migration", "convex/crm/closedLeadStageMigration.ts"],
    ["an import", "convex/crm/importProcessor.ts"],
    ["a passport reader", "convex/crm/lib/passportNameExtraction.ts"],
    ["legal text", "src/app/(public)/privacy-policy/page.js"],
    ["a workflow", ".github/workflows/hosted-quality.yml"],
    ["a guard", "tools/oxlint/citius/owners.ts"],
    ["the reviewed list", "tools/oxlint/citius/allowances.json"],
    ["a baseline", "config/release/lint-baseline.json"],
    ["the test settings", "vitest.convex.config.mts"],
    ["the guards page", "docs/agents/guards.md"],
    ["packages", "bun.lock"],
    ["anything unknown", "src/lib/portal/dayGroups.ts"],
  ])("%s", (_what, path) => {
    expect(needed(file(path))).toBe(true);
  });

  test("when a plain screen changes a price, a permission or a delete", () => {
    const path = "src/components/portal/workspace/HomeCard.tsx";
    expect(needed(file(path, ["<b>{formatMoney(row.total)}</b>"]))).toBe(true);
    expect(needed(file(path, ["{row.canEdit ? <Edit /> : null}"]))).toBe(true);
    expect(needed(file(path, [], { removed: ["if (!canSeeRow(row)) return null;"] }))).toBe(true);
    expect(needed(file(path, ["<button onClick={() => removeTrip(id)}>"]))).toBe(true);
    expect(needed(file(path, ["{/* biome-ignore lint/a11y: later */}"]))).toBe(true);
  });

  test("when a test loses a line, is skipped or goes away", () => {
    const path = "src/lib/portal/dayGroups.test.ts";
    expect(needed(file(path, ["x"], { removed: ["expect(a).toBe(1);"] }))).toBe(true);
    expect(needed(file(path, ["test.skip('later', () => {});"]))).toBe(true);
    expect(needed(file(path, [], { status: "deleted" }))).toBe(true);
  });

  test("when a sensitive file is moved to a harmless name", () => {
    const moved = { previousPath: "convex/crm/invoiceCommands.ts", status: "renamed" as const };
    expect(needed(file("src/components/Plain.tsx", [], moved))).toBe(true);
  });

  test("when one of many files is sensitive, and when there is nothing to judge", () => {
    expect(needed(file("docs/UX_MAP.md"), file("convex/bookings.ts"))).toBe(true);
    expect(needed()).toBe(true);
  });
});

describe("The checks themselves cannot be changed without a second reader", () => {
  test(
    "One changed line, a deletion or a move of any such file in the project",
    async () => {
      const listed = await runChild("git", ["ls-files"], {
        cwd: resolve(import.meta.dir, "../.."),
      });
      const locked = listed.stdout
        .split("\n")
        .filter((path) => LOCKED.test(path) && !path.startsWith("vendor/"));
      expect(locked.length).toBeGreaterThan(100);
      const open = locked.filter(
        (path) =>
          !(
            needed(file(path, ["x"], { removed: ["y"] })) &&
            needed(file(path, [], { status: "deleted" })) &&
            needed(file("docs/plain.md", [], { previousPath: path, status: "renamed" }))
          )
      );
      expect(open).toEqual([]);
    },
    CHILD_TEST_TIMEOUT_MS
  );
});

/** A change to a whole file, as git gives it: the lines are the ones that differ. */
function edit(path: string, before: string, after: string): ChangedFile {
  const [old, next] = [before.split("\n"), after.split("\n")];
  return file(
    path,
    next.filter((line) => !old.includes(line)),
    { contents: () => ({ after, before }), removed: old.filter((line) => !next.includes(line)) }
  );
}
const CARD = "src/components/portal/workspace/operations/RoomCard.tsx";
const SCREEN = `import { Panel } from "./Panel";
// How a room looks.
export function RoomCard({ busy, isHead, ready, row, save, saveAll }) {
  return (
    <section className={cx("p-4", busy && "bg-slate-50")}>
      <h2 className="text-lg">Rooms for the group</h2>
      <p>Choose who shares.</p>
      <p>Rooms close 30 days before.</p>
      <td>{row.total}</td>
      {ready && isHead ? <Panel /> : null}
      <button className="p-2" disabled={busy} onClick={() => save(row)} type="button">
        Save
      </button>
    </section>
  );
}
`;
const swap = (from: string, to: string) => {
  expect(SCREEN).toContain(from);
  return edit(CARD, SCREEN, SCREEN.replace(from, to));
};

describe("A small screen change that is not proven harmless needs a second reader", () => {
  test.each([
    ["a button loses its disabled", " disabled={busy}", ""],
    ["a press does something else", "save(row)}", "saveAll(row)}"],
    ["a panel for heads is shown to everybody", "ready && isHead", "ready"],
    ["a total is divided by 100", "{row.total}", "{row.total / 100}"],
    ["a condition is turned round", "ready && isHead ?", "ready || isHead ?"],
    ["a value is read from another field", "row.total", "row.count"],
    ["an import points elsewhere", "./Panel", "./OtherPanel"],
    ["the words on a button change", "        Save\n", "        Remove\n"],
    ["a number people read changes", "30 days", "90 days"],
    ["a class hides something", 'className="text-lg"', 'className="hidden text-lg"'],
    ["a class covers something", 'className="text-lg"', 'className="fixed inset-0 text-lg"'],
    ["a class stops presses", 'className="p-2"', 'className="pointer-events-none p-2"'],
    ["the test of a class changes", "busy && ", "ready && "],
    ["plain words change", "Choose who shares.", "Pick who shares a room."],
    ["a space people see goes away", "Choose who shares.", "Choose who shares. "],
    ["a class for size changes", 'className="text-lg"', 'className="mt-2 text-xl"'],
    ["a class with a condition changes", '"bg-slate-50"', '"bg-slate-100"'],
    ["a comment that a tool obeys", "// How a room looks.", "// @ts-nocheck"],
    ["code hides in a comment's place", "// How a room looks.", "save(null);"],
    ["the file no longer reads as code", "</section>", ""],
  ])("%s", (_what, from, to) => {
    expect(reviewAnswer([swap(from, to)]).needed).toBe(true);
  });

  test("and so does one whose whole file was not read", () => {
    expect(needed(file(CARD, ["<h2>Rooms</h2>"], { removed: ["<h2>Room</h2>"] }))).toBe(true);
  });
});

test("A file of types is judged like any other, and does not stop the answer", () => {
  const before = "declare module 'x' {\n  const a: string;\n}\n";
  const path = "src/types/x.d.ts";
  expect(reviewAnswer([edit(path, before, `// Why.\n${before}`)]).needed).toBe(false);
  expect(reviewAnswer([edit(path, before, before.replace("string", "number"))]).needed).toBe(true);
});

describe("A test change that is not only a new test needs a second reader", () => {
  const TESTS = `import { expect, test } from "bun:test";
const now = 5;
describe("days", () => {
  test("one", () => {
    expect(now).toBe(5);
  });
});
`;
  const path = "src/lib/portal/dayGroups.test.ts";
  test.each([
    ["it returns before it checks", "    expect(now)", "    return;\n    expect(now)"],
    ["it checks something weaker", "toBe(5)", "toBeDefined()"],
    [
      "a mock is put in for everybody",
      "const now = 5;",
      'const now = 5;\nmock.module("x", () => ({}));',
    ],
    ["something runs before each", "const now = 5;", "const now = 5;\nbeforeEach(() => reset());"],
    ["it is skipped", 'test("one"', 'test.skip("one"'],
  ])("%s", (_what, from, to) => {
    expect(needed(edit(path, TESTS, TESTS.replace(from, to)))).toBe(true);
  });

  test.each([
    ["runs alone", 'test.only("two", () => {});'],
    ["runs alone by its name in brackets", 'test["only"]("two", () => {});'],
    ["runs alone by an option", 'test("two", { only: true }, () => {});'],
    ["is skipped", 'test.skip("two", () => {});'],
    ["runs only at times", 'test.if(false)("two", () => {});'],
    ["replaces a module", 'test("two", () => { mock.module("x", () => ({})); });'],
    ["replaces a module in Vitest", 'vi.mock("x"); test("two", () => {});'],
  ])("a new test that %s, in an old file and in a new one", (_what, added) => {
    expect(needed(edit(path, TESTS, `${TESTS}${added}\n`))).toBe(true);
    expect(needed(file(path, added.split("\n"), { status: "added" }))).toBe(true);
  });

  test("but one that only has such a word in its name does not", () => {
    const added = 'test("only staff see it, and none is skipped", () => {});';
    expect(needed(edit(path, TESTS, `${TESTS}${added}\n`))).toBe(false);
  });

  test("but a new test in the group or beside it does not", () => {
    const inside = TESTS.replace("  });\n});", '  });\n  test("two", () => {});\n});');
    expect(needed(edit(path, TESTS, inside))).toBe(false);
    expect(needed(edit(path, TESTS, `${TESTS}test("three", () => {});\n`))).toBe(false);
  });
});

describe("A test that changes what all tests share needs a second reader until it puts it back", () => {
  const path = "src/lib/portal/dayGroups.test.ts";
  const OLD = 'test("one", () => {});\n';
  const inNew = (code: string) => needed(file(path, code.split("\n"), { status: "added" }));
  const inOld = (code: string) => needed(edit(path, OLD, `${OLD}${code}\n`));
  const SET = 'process.env.PAY_KEY = "x";';

  test.each([
    ["a setting", `test("two", () => { ${SET} });`],
    ["a setting by its name in brackets", 'test("two", () => { process.env["PAY_KEY"] = "x"; });'],
    ["a setting it removes", 'test("two", () => { delete process.env.PAY_KEY; });'],
    ["a setting through the runner", 'test("two", () => { vi.stubEnv("PAY_KEY", "x"); });'],
    [
      "a setting under a second name",
      'test("two", () => { const env = process.env; env.PAY_KEY = "x"; });',
    ],
    [
      "another setting than the one it puts back",
      `test("two", () => { try { ${SET} } finally { delete process.env.OTHER; } });`,
    ],
    [
      "a setting that only the test beside it puts back",
      `test("two", () => { try { ${SET} } finally { delete process.env.PAY_KEY; } }); test("three", () => { ${SET} });`,
    ],
  ])("%s, in an old file and in a new one", (_what, code) => {
    expect(inOld(code)).toBe(true);
    expect(inNew(code)).toBe(true);
  });

  test.each([
    ["the clock", 'test("two", () => { vi.useFakeTimers(); });'],
    ["a global", 'test("two", () => { globalThis.fetch = fake; });'],
    ["a method", 'test("two", () => { spyOn(console, "error"); });'],
  ])("%s, in an old file", (_what, code) => {
    expect(inOld(code)).toBe(true);
  });

  test.each([
    [
      "in a finally",
      `test("two", () => { try { ${SET} } finally { delete process.env.PAY_KEY; } });`,
    ],
    [
      "without the delete word",
      `test("two", () => { try { ${SET} } finally { Reflect.deleteProperty(process.env, "PAY_KEY"); } });`,
    ],
    [
      "when a promise ends",
      `test("two", () => { ${SET} return run().finally(() => { delete process.env.PAY_KEY; }); });`,
    ],
    [
      "through the runner",
      'test("two", () => { vi.stubEnv("PAY_KEY", "x"); check(); vi.unstubAllEnvs(); });',
    ],
    [
      "at its end",
      `test("two", () => { ${SET} check(); if (was) { process.env.PAY_KEY = was; } else { delete process.env.PAY_KEY; } });`,
    ],
    [
      "with the real clock",
      'test("two", () => { try { setSystemTime(5); } finally { setSystemTime(); } });',
    ],
  ])("but not when it puts it back %s", (_what, code) => {
    expect(inOld(code)).toBe(false);
    expect(inNew(code)).toBe(false);
  });

  test.each([
    ["after each test", "afterEach(() => { delete process.env.PAY_KEY; });"],
    [
      "with a helper",
      "function restore(name, value) { process.env[name] = value; }\nafterEach(() => { restore('PAY_KEY', was); });",
    ],
    [
      "with a helper it hands over",
      "const restore = () => { process.env = was; };\nafterEach(restore);",
    ],
    [
      "under a second name",
      "const env = fromPartial(process.env);\nafterEach(() => { for (const key of KEYS) { env[key] = was[key]; } });",
    ],
  ])("nor in a new file that puts it back %s", (_what, code) => {
    expect(inNew(`${code}\ntest("two", () => { ${SET} });`)).toBe(false);
  });

  test("and a copy of the settings is its own", () => {
    expect(
      inNew('test("two", () => { const env = { ...process.env }; env.PAY_KEY = "x"; });')
    ).toBe(false);
  });
});

describe("A second reader is not needed", () => {
  test("for plain documents and new test files", () => {
    expect(needed(file("docs/UX_MAP.md"))).toBe(false);
    const added = file("src/lib/portal/days.test.ts", ["test('x', () => {});"], {
      status: "added",
    });
    expect(needed(added)).toBe(false);
  });

  test.each([
    [
      "words on a new line",
      "<p>Choose who shares.</p>",
      "<p>\n        Choose who shares.\n      </p>",
    ],
    ["a comment", "// How a room looks.", "// How one room is shown."],
    ["only the layout", "<td>{row.total}</td>", "<td>\n        {row.total}\n      </td>"],
  ])("for %s", (_what, from, to) => {
    expect(reviewAnswer([swap(from, to)])).toMatchObject({ needed: false, reasons: [] });
  });

  test("for a new digest of the backend, and nothing beside it", () => {
    const digest = `export const SOURCE = "${"0a".repeat(32)}";`;
    expect(needed(file("convex/e2eDeploymentIdentity.ts", [digest]))).toBe(false);
    expect(needed(file("convex/e2eDeploymentIdentity.ts", [digest, "allow = true;"]))).toBe(true);
  });
});

test("The most sensitive file is read first, before its test", () => {
  const answer = reviewAnswer([
    file("docs/agents/guards.md"),
    file("convex/crm/invoiceCommands.test.ts", ["x"], { removed: ["y", "z", "w"] }),
    file("convex/crm/invoiceCommands.ts"),
  ]);
  expect(answer.readFirst[0]).toBe("convex/crm/invoiceCommands.ts");
  expect(answer.reasons[0]?.why).toContain("money");
});

test("Reasons and files come by risk, money first and the checks themselves after the data", () => {
  const { readFirst, reasons } = reviewAnswer([
    file("config/guards/quick.ts"),
    file("convex/crm/closedLeadStageMigration.ts"),
    file("convex/lib/notificationText.ts"),
    file("convex/lib/guestContacts.ts"),
    file("convex/crm/activityRetention.ts"),
    file("convex/auth.ts"),
    file("convex/crm/invoiceCommands.ts"),
  ]);
  expect(reasons.map(({ risk }) => risk)).toEqual([
    "money",
    "sign-in and permissions",
    "deletion and retention",
    "personal data",
    "messages to people",
    "stored data and migrations",
    "the checks themselves",
  ]);
  expect(readFirst[0]).toBe("convex/crm/invoiceCommands.ts");
  expect(readFirst.at(-1)).toBe("config/guards/quick.ts");
});

test("Reads a real git diff, with new, moved, deleted and binary files", () => {
  const diff = `diff --git a/src/a b.ts b/src/a b.ts
index 1..2 100644
--- a/src/a b.ts\t
+++ b/src/a b.ts\t
@@ -1 +1 @@
-old
+new
diff --git a/one.ts b/two.ts
similarity index 90%
rename from one.ts
rename to two.ts
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-x
diff --git a/p.png b/p.png
new file mode 100644
Binary files /dev/null and b/p.png differ
`;
  expect(readDiff(diff)).toEqual([
    {
      added: ["new"],
      path: "src/a b.ts",
      previousPath: undefined,
      removed: ["old"],
      status: "changed",
    },
    { added: [], path: "two.ts", previousPath: "one.ts", removed: [], status: "renamed" },
    { added: [], path: "gone.ts", previousPath: undefined, removed: ["x"], status: "deleted" },
    { added: ["(binary)"], path: "p.png", previousPath: undefined, removed: [], status: "added" },
  ]);
});

describe("The page for people says what the command says", () => {
  const root = resolve(import.meta.dir, "../..");
  const page = readFileSync(resolve(root, "docs/agents/second-reader.md"), "utf8");
  const rows = [...page.matchAll(PAGE_ROW)].map(([, risk = "", path = ""]) => ({ path, risk }));

  test("The same risks, in the same order", () => {
    expect(rows.map(({ risk }) => risk)).toEqual(RISKS);
  });

  test("Each example is a real file, and the command gives it that risk", () => {
    for (const { path, risk } of rows) {
      expect(existsSync(resolve(root, path))).toBe(true);
      expect(reviewAnswer([file(path)]).reasons.map((reason) => reason.risk)).toContain(risk);
    }
  });

  test("The same kinds of change go without a reader", () => {
    expect(page.replace(SPACES, " ")).toContain(`all of it is ${GOES_WITHOUT}.`);
  });

  test("It is short enough to be read", () => {
    expect(page.split("\n").length).toBeLessThan(61);
    const brief = readFileSync(resolve(root, "docs/agents/brief-template.md"), "utf8");
    expect(brief.split("\n").length).toBeLessThan(41);
  });
});
