import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ALL_ROLES } from "../crm/lib/rolePolicy";
import { compareWithRecord } from "./record.fixture";

const root = mkdtempSync(join(tmpdir(), "records-"));
const place = { accept: "accept", at: pathToFileURL(`${root}/`), path: "records", who: "It" };
const NOTICE = "  + notice to Finance: Paid";
const PAY = [
  "crm/a:pay by Finance",
  "  answers null",
  NOTICE,
  "crm/a:stop by Admin",
  "  answers 1",
];
const text = (lines: readonly string[]) => `${lines.join("\n")}\n`;
const compare = (lines: readonly string[]) =>
  compareWithRecord("kept", new Map([["crm/a", text(lines)]]), place);

beforeEach(() => {
  rmSync(join(root, "kept"), { force: true, recursive: true });
  mkdirSync(join(root, "kept"));
  writeFileSync(join(root, "kept/crm.a.txt"), text(PAY));
});
afterAll(() => rmSync(root, { force: true, recursive: true }));

describe("A record", () => {
  test("says nothing when nothing changed", () => {
    expect(compare(PAY)).toBe("");
  });

  const [pay, answer, notice, stop, one] = PAY;
  test.each([
    ["a notice sent twice", [pay, answer, notice, notice, stop, one], `now${NOTICE}`],
    ["a notice not sent", [pay, answer, stop, one], `was${NOTICE}`],
    ["another order", [pay, notice, answer, stop, one], "crm/a:pay by Finance  (the same lines"],
    [
      "functions in another order",
      [stop, one, pay, answer, notice],
      "The same functions in another",
    ],
    ["a function that is gone", [pay, answer, notice], "crm/a:stop by Admin  (gone)"],
    ["a new function", [...PAY, "crm/a:go by Admin", "  answers 2"], "crm/a:go by Admin  (new)"],
  ])("names %s", (_what, lines, words) => {
    expect(compare(lines)).toContain(words);
  });

  test("names a whole module that is gone, unless another test looks after it", () => {
    writeFileSync(join(root, "kept/crm.gone.txt"), text(PAY));
    expect(compare(PAY)).toContain("crm.gone.txt  (gone");
    const entries = new Map([["crm/a", text(PAY)]]);
    expect(compareWithRecord("kept", entries, { ...place, isPart: true })).toBe("");
  });

  const access = (...lines: string[]) => text(["crm/a:archive (mutation)", ...lines]);
  const ADMIN_ONLY = access("  yes done: Admin", "  no  FORBIDDEN: everyone else");
  const accepted = (before: string, after: string) => {
    const told: string[] = [];
    writeFileSync(join(root, "kept/crm.a.txt"), before);
    const tell = (line: string) => told.push(line);
    const words = compareWithRecord("kept", new Map([["crm/a", after]]), {
      ...place,
      accepting: true,
      tell,
    });
    expect(words).toBe("");
    expect(readFileSync(join(root, "kept/crm.a.txt"), "utf8")).toBe(after);
    return told.join("\n");
  };

  test("says line by line what it accepts, and nothing when there is nothing to accept", () => {
    const after = text(PAY.map((line) => line.replace("Paid", "Refused")));
    expect(accepted(text(PAY), after)).toBe(
      [
        "Accepted in records/kept:",
        "crm/a:pay by Finance",
        `  was${NOTICE}`,
        "  now  + notice to Finance: Refused",
        "",
      ].join("\n")
    );
    expect(accepted(text(PAY), text(PAY))).toBe("");
  });

  test.each([
    ["a role", access("  yes done: Admin, Sales", "  no  FORBIDDEN: everyone else"), "Sales"],
    [
      "everybody",
      access("  yes done: every role, Signed out"),
      [...ALL_ROLES.filter((role) => role !== "Admin"), "Signed out"].join(", "),
    ],
    [
      "a role that gets another answer",
      access("  yes 2 rows (a): Admin", "  yes 2 rows (b): HR", "  no  FORBIDDEN: everyone else"),
      "HR",
    ],
  ])("says first that %s is newly let in", (_who, after, names) => {
    const line = `NEWLY LET IN to crm/a:archive (mutation): ${names}`;
    expect(accepted(ADMIN_ONLY, after).split("\n")[1]).toBe(line);
    writeFileSync(join(root, "kept/crm.a.txt"), ADMIN_ONLY);
    const refused = compareWithRecord("kept", new Map([["crm/a", after]]), place);
    expect(refused.split("\n")[1]).toBe(line);
  });

  test("does not say so of somebody who is shut out, or gets in as before", () => {
    const wide = access("  yes done: Admin, Sales", "  no  FORBIDDEN: everyone else");
    expect(accepted(wide, ADMIN_ONLY)).not.toContain("NEWLY");
    expect(accepted(wide, access("  yes 1 rows: Sales, Admin"))).not.toContain("NEWLY");
  });

  test.each(["0 rows", "0 rows (b)", "nothing"])("says so of a role that got %s before", (got) => {
    const empty = access(`  yes ${got}: HR`, "  yes 4 rows: Admin");
    const full = access("  yes 4 rows: Admin, HR");
    expect(accepted(empty, full)).toContain("NEWLY LET IN to crm/a:archive (mutation): HR\n");
    expect(accepted(full, empty)).not.toContain("NEWLY");
  });

  test("of the staff screens is there for each role and for nobody else", () => {
    const files = readdirSync(new URL("../../src/flows/records/buttons", import.meta.url));
    expect(files).toHaveLength(ALL_ROLES.length);
    expect(new Set(files)).toEqual(new Set(ALL_ROLES.map((role) => `${role}.txt`)));
  });
});
