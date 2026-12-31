import { describe, expect, test } from "bun:test";
import { inOrderOfUse } from "./ConfirmedTrip";

const trip = (destination, travelStartDate, travelEndDate = travelStartDate) => ({
  destination,
  itinerary: { content: "Day 1: Arrive", title: destination },
  travelEndDate,
  travelStartDate,
});
const order = (trips, clock) => {
  const inOrder = inOrderOfUse(trips, clock);
  return {
    lead: inOrder.lead?.destination,
    trips: inOrder.trips.map(({ destination }) => destination),
  };
};

describe("Which trip comes first", () => {
  test("A trip stays in use through its last day where the reader is, and not a minute longer", () => {
    const trips = [trip("Peru", "2027-02-09", "2027-02-12"), trip("Leh", "2027-05-01")];
    // In India it is already 13 February then.
    expect(order(trips, "2027-02-12T23:59")).toEqual({ lead: "Peru", trips: ["Peru", "Leh"] });
    expect(order(trips, "2027-02-13T00:00")).toEqual({ lead: "Leh", trips: ["Leh", "Peru"] });
  });

  test("A trip without dates is still to come, after those with dates and before past ones", () => {
    const trips = [trip("Undated", ""), trip("Past", "2026-02-09"), trip("Soon", "2027-03-01")];
    expect(order(trips, "2027-02-12T10:00")).toEqual({
      lead: "Soon",
      trips: ["Soon", "Undated", "Past"],
    });
    expect(order(trips.slice(0, 2), "2027-02-12T10:00").lead).toBe("Undated");
  });

  test("Without a clock no trip is taken for past", () => {
    expect(order([trip("Leh", "2020-05-01")], "").lead).toBe("Leh");
  });
});
