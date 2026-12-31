import { describe, expect, test } from "bun:test";
import { getTempleJourneyPlan, suggestNextJourneys } from "./journeyPlanner";

describe("Sacred bharat journey planner", () => {
  test("Returns journey metadata for kedarnath", () => {
    const plan = getTempleJourneyPlan("kedarnath", []);
    expect(plan).not.toBeNull();
    expect(plan?.pointsAvailable).toBe(120);
    expect(plan?.nearestAirport).toContain("Dehradun");
    expect(plan?.nearbySacredPlaces.length).toBeGreaterThan(0);
    expect(plan?.visited).toBe(false);
  });

  test("Marks visited temples in nearby list", () => {
    const plan = getTempleJourneyPlan("kedarnath", ["badrinath"]);
    const badrinath = plan?.nearbySacredPlaces.find((p) => p.id === "badrinath");
    expect(badrinath?.visited).toBe(true);
    expect(plan?.suggestedNextTempleId).not.toBe("badrinath");
  });

  test("Finds the places close by and says nothing where it knows nothing", () => {
    const plan = getTempleJourneyPlan("harsiddhi");
    expect(plan?.nearbySacredPlaces.map((place) => place.id)).toContain("mahakaleshwar");
    expect(plan).toMatchObject({ background: null, bestSeason: null, nearestAirport: null });
    expect(getTempleJourneyPlan("not-a-place")).toBeNull();
  });

  test("Does not suggest a place already visited under its old id", () => {
    const suggested = suggestNextJourneys(["ujjain", "rameswaram"], { limit: 200 });
    const ids = suggested.map((plan) => plan.temple.id);
    expect(ids).toHaveLength(180);
    expect(ids).not.toContain("mahakaleshwar");
  });

  test("Suggests high-value unvisited temples for a trail", () => {
    const plans = suggestNextJourneys([], { limit: 2, trailSlug: "char-dham-trail" });
    expect(plans.length).toBe(2);
    expect(plans[0]?.pointsAvailable).toBeGreaterThanOrEqual(plans[1]?.pointsAvailable ?? 0);
  });
});
