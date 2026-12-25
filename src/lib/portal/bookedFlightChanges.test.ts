import { describe, expect, test } from "bun:test";
import { type BookedFlightChanges, changedLines } from "./bookedFlightChanges";

type Itinerary = BookedFlightChanges["flights"][number]["becomes"];
type Leg = Itinerary["legs"][number];

const leg = (over: Partial<Leg> = {}): Leg => ({
  airline: "Synthetic Air",
  arriveTime: "11:25",
  date: "2027-02-11",
  dateLabel: null,
  departTime: "02:40",
  flightNumber: "SY 1",
  from: "BOM",
  to: "DPS",
  ...over,
});
const lines = (now: Partial<Itinerary> | null, becomes: Partial<Itinerary>) =>
  changedLines({
    becomes: { group: null, legs: [leg()], ...becomes },
    id: "flight-1",
    name: "Out and back",
    now: now && { group: null, legs: [leg()], ...now },
    travellers: 2,
  });

describe("what a sheet changes for travellers with a booking", () => {
  test("shows a changed leg before and after, and leaves out the others", () => {
    const home = leg({ date: "2027-02-16", from: "DPS", to: "BOM" });
    expect(lines({ legs: [leg(), home] }, { legs: [leg({ departTime: "05:10" }), home] })).toEqual([
      {
        after: "Thu 11/02/2027, 05:10 to 11:25 · SY\u00a01 · BOM to DPS",
        before: "Thu 11/02/2027, 02:40 to 11:25 · SY\u00a01 · BOM to DPS",
      },
    ]);
  });

  test("names the airline only where it changes", () => {
    expect(lines({}, { legs: [leg({ airline: "Other Air" })] })).toEqual([
      {
        after: "Thu 11/02/2027, 02:40 to 11:25 · Other Air · SY\u00a01 · BOM to DPS",
        before: "Thu 11/02/2027, 02:40 to 11:25 · Synthetic Air · SY\u00a01 · BOM to DPS",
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

  test("a flight the sheet adds was none before", () => {
    expect(lines(null, {})).toEqual([
      { after: "Thu 11/02/2027, 02:40 to 11:25 · SY\u00a01 · BOM to DPS", before: "None" },
    ]);
  });

  test("keeps the sheet's own words where it gives no date, time or stop", () => {
    const vague = leg({
      arriveTime: null,
      date: null,
      dateLabel: "To be told",
      departTime: null,
      flightNumber: "",
      from: null,
    });
    expect(lines({}, { legs: [vague] })[0].after).toBe("To be told · ? to DPS");
  });
});
