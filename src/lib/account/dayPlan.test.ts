import { describe, expect, test } from "bun:test";
import { type PackDay, planOfConfirmedTrip } from "./arrivalPack";
import { planAt } from "./dayPlan";

const TRIP = { endDate: "2027-02-12", startDate: "2027-02-09" };
const daysOf = (content: string) =>
  planOfConfirmedTrip({ itinerary: { content, title: "Plan" } }).days;
const at = (days: PackDay[], clock: string, trip = TRIP) => {
  const { coming, earlier, nextStop, today } = planAt(days, trip, clock);
  return {
    coming: coming.map(({ day }) => day),
    earlier: earlier.map(({ day }) => day),
    nextStop,
    today: today < 0 ? null : coming[today].day,
  };
};

describe("Where a reader is in a day plan", () => {
  const dated = daysOf(
    "Day 1 (2027-02-09): Lake\nDay 2 (2027-02-10): 09:00 Fort. 14:30 Tea.\nDay 4 (2027-02-12): Home"
  );

  test("Finds today and the next stop, and sets apart the days that are over", () => {
    expect(at(dated, "2027-02-10T08:59")).toEqual({
      coming: ["Day 2", "Day 4"],
      earlier: ["Day 1"],
      nextStop: 0,
      today: "Day 2",
    });
    expect(at(dated, "2027-02-10T09:00").nextStop).toBe(1);
    expect(at(dated, "2027-02-10T14:30").nextStop).toBe(-1);
  });

  test("Names no day as today on a day the plan leaves out", () => {
    expect(at(dated, "2027-02-11T10:00")).toEqual({
      coming: ["Day 4"],
      earlier: ["Day 1", "Day 2"],
      nextStop: -1,
      today: null,
    });
  });

  test.each(["", "2027-01-01T10:00", "2027-03-01T10:00"])(
    "Keeps the whole plan in one piece before and after the trip, and without a clock (%j)",
    (clock) => {
      expect(at(dated, clock)).toEqual({
        coming: ["Day 1", "Day 2", "Day 4"],
        earlier: [],
        nextStop: -1,
        today: null,
      });
    }
  );

  test("Reads a date without a year in the year of the trip, over New Year too", () => {
    const trip = { endDate: "2027-01-02", startDate: "2026-12-30" };
    const days = daysOf("Day 1 (30 Dec): Leh\nDay 2 (31 Dec): Fort\nDay 3 (1 Jan): Lake");
    expect(at(days, "2027-01-01T10:00", trip).today).toBe("Day 3");
  });

  test("Counts days without dates only when they fill the trip exactly", () => {
    const four = daysOf("Day 1: A\nDay 2 to 3: 09:00 B.\nDay 4: C");
    expect(at(four, "2027-02-11T08:00")).toMatchObject({ nextStop: -1, today: "Day 2 to 3" });
    expect(at(daysOf("Day 1: A\nDay 2: B"), "2027-02-10T08:00").today).toBeNull();
  });

  test("Marks nothing by counting when a written date cannot be read", () => {
    const days = daysOf("Day 1 (Tue 9): A\nDay 2: B\nDay 3: C\nDay 4: D");
    expect(at(days, "2027-02-10T08:00").today).toBeNull();
  });
});
