import { describe, expect, test } from "bun:test";
import { type DayPlanDay, dayPlanText } from "../../../convex/lib/dayPlan";
import { isTripOver, packForConfirmedTrip } from "./arrivalPack";
import { renderArrivalPack } from "./arrivalPackDocument";

const BARE_DATE = /2027-\d/;
const NOW = Date.parse("2026-12-31T08:00:00Z");
const DATES = { travelEndDate: "2027-02-12", travelStartDate: "2027-02-09" };
const packOf = (content: string) =>
  packForConfirmedTrip(
    { destination: "Srinagar", itinerary: { content, title: "Plan" }, ...DATES },
    NOW
  );
const headings = (content: string) =>
  packOf(content)?.days.map(({ day, title }) => `${day} | ${title}`);
const stop = (place: string, time: string | null): DayPlanDay["stops"][number] => ({
  endTime: null,
  id: place,
  mapPlace: null,
  meetingPoint: null,
  note: null,
  place,
  time,
});

describe("Days of an Arrival Pack from the office's plan", () => {
  test("The staff editor's text shows its dates as people write them, never bare", () => {
    const content = dayPlanText([
      { date: "2027-02-09", stops: [], title: "Dal Lake" },
      {
        date: "2027-02-10",
        stops: [stop("Mughal gardens", "09:00"), stop("Old city", "14:30")],
        title: "Gardens",
      },
      { date: "2027-02-12", stops: [stop("Fly home", null)], title: null },
    ]);
    const pack = packOf(content);
    expect(pack?.days).toEqual([
      { day: "Day 1", details: ["9 February 2027"], text: "", title: "Dal Lake" },
      {
        day: "Day 2",
        details: [],
        text: "09:00 Mughal gardens. 14:30 Old city.",
        title: "10 February 2027",
      },
      { day: "Day 4", details: ["12 February 2027"], text: "", title: "Fly home" },
    ]);
    const file = pack ? renderArrivalPack(pack, NOW) : "";
    expect(file).toContain("9 February 2027");
    expect(file).not.toMatch(BARE_DATE);
  });

  test.each([
    ["Day 1-2: Srinagar\nDay 3: Home", ["Day 1-2 | Srinagar", "Day 3 | Home"]],
    ["Day 1 - 2: Srinagar", ["Day 1 - 2 | Srinagar"]],
    ["Day 1–2 (9 Feb) - Srinagar", ["Day 1–2 | Srinagar"]],
    ["Day 1 & 2: Leh\nDay 3 and 4 - Nubra", ["Day 1 & 2 | Leh", "Day 3 and 4 | Nubra"]],
    ["Day 1 to 3: Leh", ["Day 1 to 3 | Leh"]],
    ["Days 1-3: Leh. Days 4 & 5: Nubra", ["Days 1-3 | Leh", "Days 4 & 5 | Nubra"]],
    ["Day 1 to 3 star hotel", ["Day 1 | to 3 star hotel"]],
    ["Day 1 arrival", ["Day 1 | arrival"]],
    ["Day 1 - 2 nights by the lake", ["Day 1 | 2 nights by the lake"]],
    ["Day 1: Arrive. Day 2: Fort.", ["Day 1 | Arrive", "Day 2 | Fort"]],
  ])("Reads the headings of %j", (content, expected) => {
    expect(headings(content)).toEqual(expected);
  });

  test("Keeps a note in brackets, and the lines under a day", () => {
    expect(packOf("Day 1 (9 Feb): Srinagar\nBring a coat.")?.days).toEqual([
      { day: "Day 1", details: ["9 Feb"], text: "Bring a coat.", title: "Srinagar" },
    ]);
  });
});

test("A trip is over from the day after its last, in India", () => {
  expect(isTripOver(DATES, Date.parse("2027-02-12T18:00:00Z"))).toBe(false);
  expect(isTripOver(DATES, Date.parse("2027-02-12T19:00:00Z"))).toBe(true);
  expect(isTripOver({ ...DATES, travelEndDate: "" }, Date.parse("2027-02-09T19:00:00Z"))).toBe(
    true
  );
});
