import { describe, expect, test } from "bun:test";
import { flightDate } from "./customerTripDetails";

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
