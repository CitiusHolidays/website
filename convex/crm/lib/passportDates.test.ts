import { describe, expect, test } from "bun:test";
import { passportDateState } from "../passportExpiry";
import { looksWrong, passportDatesProblems } from "./passportDates";

/** "DD/MM/YYYY" holds no digits. */
const A_YEAR = /\d{4}/;
const TODAY = "2027-01-01";
const TRIP = { lastDay: "2027-01-20", today: TODAY };

describe("What a passport's dates say", () => {
  test.each([
    ["today, before the trip", TODAY, "endsBeforeTripOver"],
    ["the day before the start", "2027-01-14", "endsBeforeTripOver"],
    ["a day during the trip", "2027-01-17", "endsBeforeTripOver"],
    ["the last day, on which it still holds", "2027-01-20", "endingSoon"],
    ["the day after the last one", "2027-01-21", "endingSoon"],
  ] as const)("a passport that ends %s", (_when, expiryDate, state) => {
    expect(passportDateState({ expiryDate, ...TRIP })).toBe(state);
  });

  test("a passport that ends before it was issued looks wrong, however far ahead it ends", () => {
    expect(looksWrong({ expiryDate: "2026-05-03", issueDate: "2026-05-04" }, TODAY)).toBe(true);
    expect(looksWrong({ expiryDate: "2034-05-03", issueDate: "2035-05-03" }, TODAY)).toBe(true);
    expect(looksWrong({ expiryDate: "2026-05-05", issueDate: "2026-05-04" }, TODAY)).toBe(false);
  });

  test("one that ended more than twenty years ago looks wrong, and twenty years to the day does not", () => {
    expect(looksWrong({ expiryDate: "2006-12-31" }, TODAY)).toBe(true);
    expect(looksWrong({ expiryDate: "2007-01-01" }, TODAY)).toBe(false);
    expect(looksWrong({ expiryDate: "1936-04-18" }, TODAY)).toBe(true);
  });

  test("a date nobody can read, or none, is never called wrong", () => {
    for (const expiryDate of ["", "UNKNOWN", "2031-02-31", undefined]) {
      expect(looksWrong({ expiryDate, issueDate: "2030-01-01" }, TODAY)).toBe(false);
    }
    expect(looksWrong({ expiryDate: "2026-05-03", issueDate: "UNKNOWN" }, TODAY)).toBe(false);
  });

  test("one that simply ended has ended, and ending soon is six months from the way home", () => {
    const stateOf = (expiryDate: string) => passportDateState({ expiryDate, ...TRIP });
    expect(stateOf("2026-12-31")).toBe("ended");
    expect(stateOf("2027-07-21")).toBe("endingSoon");
    expect(stateOf("2027-07-22")).toBe("fine");
    expect(stateOf("1936-04-18")).toBe("looksWrong");
    expect(passportDateState({ expiryDate: "2028-04-18", issueDate: "2029-04-18", ...TRIP })).toBe(
      "looksWrong"
    );
  });
});

describe("What is wrong with two typed dates", () => {
  const GOOD = { expiryDate: "2031-04-18", issueDate: "2021-04-19" };
  const of = (changes: Partial<typeof GOOD>, stored = {}) =>
    passportDatesProblems({ ...GOOD, ...changes }, stored, TODAY);

  test("nothing, for a passport that ends after it was issued, also one that has ended", () => {
    expect(of({})).toEqual({});
    expect(of({ expiryDate: "2026-04-18", issueDate: "2016-04-19" })).toEqual({});
  });

  test.each([
    ["no date", { expiryDate: "" }, "expiryDate", "Type the expiry date."],
    ["not a day", { expiryDate: "2031-02-31" }, "expiryDate", "not a real date"],
    ["still long ago", { expiryDate: "1931-04-18" }, "expiryDate", "still more than twenty years"],
    ["before the issue date", { expiryDate: "2021-04-18" }, "expiryDate", "end after its issue"],
    ["on the issue date", { expiryDate: "2021-04-19" }, "expiryDate", "end after its issue"],
    ["not a day of issue", { issueDate: "2021-02-31" }, "issueDate", "not a real date"],
    ["issued tomorrow", { issueDate: "2027-01-02" }, "issueDate", "in the future"],
  ] as const)("%s is said at its own field", (_what, changes, field, words) => {
    const problems = of(changes);
    expect(Object.keys(problems)).toEqual([field]);
    expect(problems[field]).toContain(words);
  });

  test("both dates still wrong are both said", () => {
    expect(Object.keys(of({ expiryDate: "1931-04-18", issueDate: "2031-04-19" })).sort()).toEqual([
      "expiryDate",
      "issueDate",
    ]);
  });

  test("an issue date nobody knows may stay unknown, a saved one is never emptied", () => {
    expect(of({ issueDate: "" })).toEqual({});
    expect(of({ issueDate: "" }, { issueDate: "2021-04-19" }).issueDate).toContain("left empty");
  });

  test("no sentence holds a date, because a refusal is logged", () => {
    const said = JSON.stringify([
      of({ expiryDate: "1931-04-18", issueDate: "2031-04-19" }),
      of({ expiryDate: "2031-02-31", issueDate: "2021-02-31" }),
      of({ expiryDate: "2021-04-18" }),
    ]);
    expect(said).not.toMatch(A_YEAR);
  });
});
