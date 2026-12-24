import { describe, expect, test } from "bun:test";
import { type BookedFlightChanges, changedLines } from "./bookedFlightChanges";

type Change = BookedFlightChanges[number];
type Leg = Change["now"]["legs"][number];

const leg = (over: Partial<Leg> = {}): Leg => ({
  arriveTime: "11:25",
  dateLabel: "11/02/2027",
  day: "2027-02-11",
  departTime: "02:40",
  destination: "DPS",
  flightNumber: "SY 1",
  origin: "BOM",
  ...over,
});
const lines = (now: Partial<Change["now"]>, becomes: Partial<Change["now"]>) =>
  changedLines({
    becomes: { group: null, legs: [leg()], ...becomes },
    // SAFETY: Synthetic id; the words never read it.
    flightGroupId: "flight" as Change["flightGroupId"],
    key: "key",
    name: "Out and back",
    now: { group: null, legs: [leg()], ...now },
    travellers: 2,
  });

describe("what a sheet changes on a booked flight", () => {
  test("shows a changed leg before and after, and leaves out the others", () => {
    const home = leg({ day: "2027-02-16", destination: "BOM", origin: "DPS" });
    expect(lines({ legs: [leg(), home] }, { legs: [leg({ departTime: "05:10" }), home] })).toEqual([
      {
        after: "Thu 11/02/2027, 05:10 to 11:25 · SY\u00a01 · BOM to DPS",
        before: "Thu 11/02/2027, 02:40 to 11:25 · SY\u00a01 · BOM to DPS",
      },
    ]);
  });

  test("names a leg that goes or comes, and another group", () => {
    expect(lines({ group: "A" }, { legs: [] })).toEqual([
      { after: "Whole trip", before: "Only A" },
      { after: "None", before: "Thu 11/02/2027, 02:40 to 11:25 · SY\u00a01 · BOM to DPS" },
    ]);
    expect(lines({ legs: [] }, {})[0].before).toBe("None");
  });

  test("keeps the sheet's own words where it gives no date, time or stop", () => {
    const vague = leg({
      arriveTime: "",
      dateLabel: "To be told",
      day: null,
      departTime: "",
      flightNumber: "",
      origin: "",
    });
    expect(lines({}, { legs: [vague] })[0].after).toBe("To be told · ? to DPS");
  });
});
