import { describe, expect, test } from "bun:test";
import type { Id } from "@convex/_generated/dataModel";
import {
  type BookingFlight,
  type BookingFlights,
  flightChoices,
  flightHelp,
  flightWords,
  pnrFlightLine,
} from "./bookingFlights";

// SAFETY: a made-up id is enough where nothing reads a database.
const id = (value: string) => value as Id<"flightGroups">;
const leg = (origin: string, destination: string, day: string | null, departTime = "") => ({
  dateLabel: "Day three",
  day,
  departTime,
  destination,
  flightNumber: "SY 101",
  origin,
});
const flight = (value: string, fields: Partial<BookingFlight> = {}): BookingFlight => ({
  airline: "Synthetic Air",
  canChoose: true,
  id: id(value),
  legs: [leg("BOM", "DPS", "2026-10-01", "02:40"), leg("DPS", "BOM", "2026-10-05", "16:45")],
  name: "Mumbai group",
  route: "BOM - BOM",
  ...fields,
});
const booking = (fields: Partial<BookingFlights> = {}): BookingFlights => ({
  flights: [flight("f1"), flight("f2", { name: "Second group" })],
  pnrFlightId: null,
  seatLeft: null,
  travellerCount: null,
  ...fields,
});
const JOB = { jobCardId: "job_1" };

describe("a flight in words", () => {
  test("says when it leaves, its number, every stop and its group", () => {
    expect(flightWords(flight("f1"))).toEqual({
      departs: "Thu 01/10/2026, 02:40 · SY 101",
      goes: "BOM-DPS-BOM · Synthetic Air · Mumbai group",
    });
  });

  test("keeps the sheet's words for a day it cannot read, and does without legs", () => {
    expect(flightWords(flight("f1", { legs: [leg("BOM", "DPS", null)] })).departs).toBe(
      "Day three · SY 101"
    );
    expect(flightWords(flight("f1", { legs: [] }))).toEqual({
      departs: "Synthetic Air",
      goes: "BOM - BOM · Mumbai group",
    });
  });
});

describe("the flights to choose from", () => {
  const labels = (list: ReturnType<typeof flightChoices>) =>
    list.map(({ disabled, flight: of, label }) => [of?.id ?? label, Boolean(disabled)]);

  test("wait for a Job Card, then for its list", () => {
    expect(labels(flightChoices(undefined, {}))).toEqual([["Select job card first…", false]]);
    expect(labels(flightChoices(undefined, JOB))).toEqual([
      ["No flight", false],
      ["Loading flights…", true],
    ]);
    expect(labels(flightChoices(booking(), JOB))).toEqual([
      ["No flight", false],
      ["f1", false],
      ["f2", false],
    ]);
  });

  test("leave out another group's flight, and keep naming it where it is the saved one", () => {
    const list = booking({ flights: [flight("f1"), flight("f2", { canChoose: false })] });
    expect(labels(flightChoices(list, JOB))).toEqual([
      ["No flight", false],
      ["f1", false],
    ]);
    expect(labels(flightChoices(list, { ...JOB, flightGroupId: "f2" }))).toContainEqual([
      "f2",
      true,
    ]);
  });

  test("keep a saved flight that is loading or gone", () => {
    const saved = { ...JOB, flightGroupId: "gone" };
    expect(labels(flightChoices(undefined, saved))).toContainEqual(["Loading flight…", true]);
    expect(labels(flightChoices(booking(), saved))).toContainEqual([
      "Current flight (not in this list)",
      true,
    ]);
  });
});

describe("the line under the flight", () => {
  test("says who will see a chosen flight, with a number once travellers are on the booking", () => {
    const line = (travellerCount: number | null) => flightHelp(booking({ travellerCount }), "f1");
    expect(line(null)).toBe("Travellers on this booking will see this flight in their app.");
    expect(line(0)).toBe(line(null));
    expect(line(1)).toBe("The traveller on this booking will see this flight in their app.");
    expect(line(3)).toBe("The 3 travellers on this booking will see this flight in their app.");
  });

  test("says why there is nothing to choose, and nothing while there is", () => {
    expect(flightHelp(undefined)).toBe("");
    expect(flightHelp(booking())).toBe("");
    expect(flightHelp(booking({ flights: [] }))).toContain(
      "Import Flights on the Flights & PNR page"
    );
    expect(flightHelp(booking({ flights: [flight("f1", { canChoose: false })] }))).toBe(
      "This Job Card has no flight for your group."
    );
  });

  test("names the flight of a ticket's PNR", () => {
    expect(pnrFlightLine(undefined)).toBe("Loading flight…");
    expect(pnrFlightLine(booking())).toBe("This PNR has no flight yet.");
    expect(pnrFlightLine(booking({ pnrFlightId: id("f2") }))).toBe(
      "Flight: Thu 01/10/2026, 02:40 · SY 101\nBOM-DPS-BOM · Synthetic Air · Second group"
    );
    expect(pnrFlightLine(booking({ pnrFlightId: id("f9") }))).toBe(
      "Current flight (not in this list)"
    );
  });
});
