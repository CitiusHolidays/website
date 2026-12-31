import { describe, expect, test } from "bun:test";
import { mergePlanned, mergeVisits, parseVisitDate, pickVisitDate } from "./passportDraft";

const NOW = Date.parse("2026-12-31T05:00:00Z");

describe("Visit dates", () => {
  test("Take a year, a month or a day that has begun", () => {
    for (const date of ["1900", "2026", "2024-02", "2024-02-29", "2026-12-31", " 2024 "]) {
      expect(parseVisitDate(date, NOW)).toBe(date.trim());
    }
    // Already the first of January east of us.
    expect(parseVisitDate("2027-01-01", Date.parse("2026-12-31T12:00:00Z"))).toBe("2027-01-01");
  });

  test("Refuse days that do not exist, are still to come or are not dates", () => {
    const refused =
      "2023-02-29|2024-13|2024-00|2024-04-31|1899|0000|2027|2027-01-01|24-05|2024-5|2024-05-|yesterday|2024-05-01T00:00|".split(
        "|"
      );
    expect(refused.filter((date) => parseVisitDate(date, NOW) !== null)).toEqual([]);
    expect(parseVisitDate(null, NOW)).toBeNull();
  });

  test("Keep the more exact date, then the earlier, whatever the order", () => {
    expect(pickVisitDate("2024", "2019-05")).toBe("2019-05");
    expect(pickVisitDate("2024-05-02", "2019-05-02")).toBe("2019-05-02");
    expect(pickVisitDate(undefined, "2019")).toBe("2019");
    const dates = [undefined, "2019", "2024", "2019-05", "2024-01", "2019-05-02", "2024-05-02"];
    for (const a of dates) {
      expect(pickVisitDate(a, a)).toBe(a as never);
      for (const b of dates) {
        expect(pickVisitDate(a, b)).toBe(pickVisitDate(b, a) as never);
        for (const c of dates) {
          expect(pickVisitDate(pickVisitDate(a, b), c)).toBe(
            pickVisitDate(a, pickVisitDate(b, c)) as never
          );
        }
      }
    }
  });
});

describe("Drafts", () => {
  test("Join old ids and keep the date", () => {
    const visits = [
      { templeId: "ujjain", visitedOn: "2018" },
      { templeId: "mahakaleshwar" },
      { templeId: "nowhere" },
      { templeId: "udupi", visitedOn: "2099" },
    ];
    expect(mergeVisits(visits, NOW)).toEqual([
      { templeId: "mahakaleshwar", visitedOn: "2018" },
      { templeId: "udupi" },
    ]);
  });

  test("Turn an old trail into the circuit with the same places", () => {
    expect(
      mergePlanned([
        { itemId: "char-dham-trail", itemType: "trail" },
        { itemId: "char-dham", itemType: "trail" },
        { itemId: "krishna-trail", itemType: "trail" },
        { itemId: "krishna-trail", itemType: "temple" },
      ])
    ).toEqual([
      { itemId: "char-dham", itemType: "trail" },
      { itemId: "krishna-trail", itemType: "trail" },
    ]);
  });
});
