import { describe, expect, test } from "bun:test";
import {
  calendarRange,
  type DatedTrip,
  isCalendarMonth,
  layoutMonth,
  monthAgenda,
  nextTrip,
  shiftCalendarDay,
  shiftCalendarMonth,
  tripsInMonth,
} from "./travelCalendar";

const trip = (id: string, firstDay: string, lastDay = firstDay): DatedTrip => ({
  firstDay,
  id,
  lastDay,
  queryCode: `Q-${id}`,
});
const allDays = (month: string) => layoutMonth(month, []).flatMap((week) => week.days);
/** `id column+span lane` for every bar of a week. */
const bars = (month: string, week: number, trips: DatedTrip[]) =>
  layoutMonth(month, trips)[week].bars.map(
    (bar) => `${bar.trip.id} ${bar.column}+${bar.span} ${bar.lane}`
  );

describe("Calendar days", () => {
  test("Weeks start on Monday and cover the whole month", () => {
    // 1 December 2026 is a Tuesday, 31 December a Thursday.
    expect(calendarRange("2026-12")).toEqual({ from: "2026-11-30", to: "2027-01-03" });
    expect(allDays("2026-12").filter((day) => day.inMonth)).toHaveLength(31);
    expect(layoutMonth("2026-12", []).every((week) => week.days.length === 7)).toBe(true);
  });

  test("A month that starts on Monday has no leading days, one that starts on Sunday has six", () => {
    expect(calendarRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(calendarRange("2027-08")).toEqual({ from: "2027-07-26", to: "2027-09-05" });
    expect(layoutMonth("2027-02", [])).toHaveLength(4);
    expect(layoutMonth("2027-08", [])).toHaveLength(6);
  });

  test("February has 29 days in a leap year", () => {
    expect(allDays("2028-02").filter((day) => day.inMonth)).toHaveLength(29);
    expect(shiftCalendarDay("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftCalendarDay("2027-02-28", 1)).toBe("2027-03-01");
  });

  test("Every month asks the server for at most 42 days", () => {
    for (let month = "2026-01"; month < "2029-01"; month = shiftCalendarMonth(month, 1)) {
      const { from, to } = calendarRange(month);
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
      expect(days % 7).toBe(0);
      expect(days).toBeLessThanOrEqual(42);
    }
  });

  test("Months step across a year and refuse nonsense", () => {
    expect(shiftCalendarMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftCalendarMonth("2026-01", -1)).toBe("2025-12");
    expect(["2026-12", "2000-01", "2099-12"].every(isCalendarMonth)).toBe(true);
    expect(["", "2026-13", "2026-00", "2026-1", "1999-12", "2100-01"].some(isCalendarMonth)).toBe(
      false
    );
  });
});

describe("Trip bars", () => {
  test("A one-day trip is one cell, a longer one covers its days", () => {
    expect(
      bars("2026-12", 1, [trip("a", "2026-12-08"), trip("b", "2026-12-09", "2026-12-11")])
    ).toEqual(["a 1+1 0", "b 2+3 0"]);
  });

  test("A trip across two weeks is cut at Sunday and marked as continuing", () => {
    const weeks = layoutMonth("2026-12", [trip("a", "2026-12-11", "2026-12-15")]);
    expect(weeks[1].bars[0]).toMatchObject({
      column: 4,
      continuesAfter: true,
      continuesBefore: false,
      span: 3,
    });
    expect(weeks[2].bars[0]).toMatchObject({
      column: 0,
      continuesAfter: false,
      continuesBefore: true,
      span: 2,
    });
  });

  test("A trip across the month is drawn in the leading and trailing days too", () => {
    const trips = [trip("a", "2026-11-20", "2027-01-20")];
    const weeks = layoutMonth("2026-12", trips);
    expect(weeks.every((week) => week.bars[0].span === 7)).toBe(true);
    expect(weeks[0].bars[0].continuesBefore).toBe(true);
    expect(weeks[4].bars[0].continuesAfter).toBe(true);
  });

  test("Overlapping trips stack and a free lane is used again", () => {
    expect(
      bars("2026-12", 1, [
        trip("a", "2026-12-07", "2026-12-08"),
        trip("b", "2026-12-08", "2026-12-10"),
        trip("c", "2026-12-09"),
      ])
    ).toEqual(["a 0+2 0", "b 1+3 1", "c 2+1 0"]);
  });

  test("On the same day the longer trip goes on top", () => {
    expect(
      bars("2026-12", 1, [trip("a", "2026-12-07"), trip("b", "2026-12-07", "2026-12-10")])
    ).toEqual(["b 0+4 0", "a 0+1 1"]);
  });

  test("Four fit; from the fifth on, the rest is counted on each day it covers", () => {
    const four = ["a", "b", "c", "d"].map((id) => trip(id, "2026-12-07"));
    const [, fits] = layoutMonth("2026-12", four);
    expect(fits.bars).toHaveLength(4);
    expect(fits.days[0].hidden).toBe(0);

    const six = [...four, trip("e", "2026-12-07"), trip("f", "2026-12-08")];
    const [, crowded] = layoutMonth("2026-12", six);
    expect(crowded.bars.map((bar) => bar.trip.id)).toEqual(["a", "b", "c", "f"]);
    expect(crowded.days[0]).toMatchObject({ hidden: 2 });
    expect(crowded.days[0].trips.map((row) => row.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(crowded.days[1]).toMatchObject({ hidden: 0 });
  });
});

describe("What the month says", () => {
  const trips = [
    trip("before", "2026-11-30"),
    trip("under-way", "2026-11-28", "2026-12-02"),
    trip("first", "2026-12-10", "2026-12-12"),
    trip("second", "2026-12-24"),
    trip("after", "2027-01-02"),
  ];

  test("Trips in the grey days around the month are not trips of the month", () => {
    expect(tripsInMonth("2026-12", trips).map((row) => row.id)).toEqual([
      "under-way",
      "first",
      "second",
    ]);
  });

  test("The agenda groups by start day and keeps earlier starts first", () => {
    expect(monthAgenda("2026-12", trips).map((group) => [group.day, group.trips.length])).toEqual([
      [null, 1],
      ["2026-12-10", 1],
      ["2026-12-24", 1],
    ]);
  });

  test("The next trip starts today or later, inside the month", () => {
    expect(nextTrip("2026-12", trips, "2026-12-10")?.id).toBe("first");
    expect(nextTrip("2026-12", trips, "2026-12-11")?.id).toBe("second");
    expect(nextTrip("2026-12", trips, "2026-12-25")).toBeUndefined();
    expect(nextTrip("2027-01", trips, "2026-12-21")?.id).toBe("after");
  });
});
