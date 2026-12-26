import { describe, expect, test } from "bun:test";
import { daysToGo, dueInWords } from "./jobCardListPresentation";

describe("Days to go", () => {
  test("Counts calendar days to the start, then says where the trip stands", () => {
    const at = (today: string) => daysToGo("2027-01-05", "2027-01-08", today);
    expect(at("2026-12-21")).toBe("In 15 days");
    expect(at("2027-01-04")).toBe("Tomorrow");
    expect(at("2027-01-05")).toBe("Today");
    expect(at("2027-01-08")).toBe("Travelling");
    expect(at("2027-01-09")).toBe("Ended");
  });

  test("Says nothing the dates do not say", () => {
    expect(daysToGo("", "2027-01-08", "2026-12-21")).toBeNull();
    expect(daysToGo("2027-01-05", "", "2027-01-09")).toBeNull();
  });
});

describe("Due in words", () => {
  const due = (date: string | null | undefined) => dueInWords(date, "2026-12-31");

  test("Counts calendar days across the year, and only a past date is overdue", () => {
    expect(due("2026-12-21")).toEqual({ overdue: true, words: "Overdue by 10 days" });
    expect(due("2026-12-30")).toEqual({ overdue: true, words: "Overdue by 1 day" });
    expect(due("2026-12-31")).toEqual({ overdue: false, words: "Due today" });
    expect(due("2027-01-01")).toEqual({ overdue: false, words: "Due tomorrow" });
    expect(due("2027-01-05")).toEqual({ overdue: false, words: "Due in 5 days" });
  });

  test("Says nothing without a date it can read", () => {
    for (const date of ["", null, undefined, "soon"]) {
      expect(due(date)).toBeNull();
    }
  });
});
