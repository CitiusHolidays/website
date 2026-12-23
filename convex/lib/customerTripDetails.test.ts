import { describe, expect, test } from "bun:test";
import type { Id } from "../_generated/dataModel";
import { flightDate, ownFlightGroups } from "./customerTripDetails";

describe("a flight's date", () => {
  test.each([
    ["2026-12-09", undefined, "2026-12-09"],
    ["Thu 1 Oct", "2026-09-28", "2026-10-01"],
    ["1 January", "2026-12-30", "2027-01-01"],
    ["31 Dec", "2027-01-02", "2026-12-31"],
    ["01-OCT-2026", undefined, "2026-10-01"],
    ["Thu 1 Oct", undefined, null],
    ["31 Feb", "2026-02-20", null],
    ["9 Mar", "2026-10-01", null],
    ["To be confirmed", "2026-10-01", null],
    ["", "2026-10-01", null],
  ])("%s on a trip from %s is %s", (label, tripStart, date) => {
    expect(flightDate(label, tripStart)).toBe(date);
  });
});

describe("whose flight it is", () => {
  // SAFETY: Synthetic ids, compared as text only.
  const batch = (name: string) => name as Id<"travelBatches">;
  const group = (id: string, departureDate: string, travelBatchId?: Id<"travelBatches">) => ({
    // SAFETY: Synthetic id, compared as text only.
    _id: id as Id<"flightGroups">,
    departureDate,
    travelBatchId,
  });
  const names = (groups: { _id: string }[]) => groups.map(({ _id }) => _id);
  const A = batch("A");
  const seats = (mine: string[] = [], others: string[] = []) => ({
    mine: new Set(mine),
    others: new Set(others),
  });

  test("A seat says so, and settles its day", () => {
    const groups = [group("delhi", "1 Oct"), group("mumbai", "1 Oct"), group("home", "5 Oct")];
    expect(names(ownFlightGroups(groups, seats(["mumbai"]), undefined))).toEqual([
      "mumbai",
      "home",
    ]);
  });

  test("Without a seat, the only flight of the day is theirs; one of two is not shown", () => {
    const groups = [group("delhi", "1 Oct"), group("mumbai", "1 Oct"), group("home", "5 Oct")];
    expect(names(ownFlightGroups(groups, seats(), undefined))).toEqual(["home"]);
  });

  test("A trip flight that seats others but not them is not shown", () => {
    const groups = [group("out", "1 Oct"), group("home", "5 Oct"), group("batch-a", "7 Oct", A)];
    expect(names(ownFlightGroups(groups, seats([], ["out", "batch-a"]), A))).toEqual([
      "home",
      "batch-a",
    ]);
  });

  test("Their Travel Batch's flight comes before the trip's, and another batch's never shows", () => {
    const groups = [
      group("trip", "1 Oct"),
      group("batch-a", "1 Oct", A),
      group("batch-b", "5 Oct", batch("B")),
    ];
    expect(names(ownFlightGroups(groups, seats(), A))).toEqual(["batch-a"]);
    expect(names(ownFlightGroups(groups, seats(), undefined))).toEqual(["trip"]);
  });
});
