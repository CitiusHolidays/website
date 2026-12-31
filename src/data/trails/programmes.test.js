import { describe, expect, test } from "bun:test";
import { TRAILS } from "./catalog.js";
import { heightByDay, programmesOnSale } from "./programmes.js";

describe("Pilgrimage programmes side by side", () => {
  test("Compares only what is on sale, on the same facts in the same order", () => {
    const programmes = programmesOnSale();
    expect(programmes.map(({ slug }) => slug)).toEqual([
      "kailash-mansarovar-14day",
      "kailash-aerial-3day",
    ]);
    const labels = programmes.map(({ facts }) => facts.map(({ label }) => label));
    expect(labels[0]).toEqual(labels[1]);
  });

  test("Every fact is the trail's own words, and one it does not state stays empty", () => {
    for (const programme of programmesOnSale()) {
      const trail = JSON.stringify(TRAILS.find(({ slug }) => slug === programme.slug));
      for (const { label, value } of programme.facts.filter((fact) => fact.label !== "Season")) {
        expect(`${label}: ${trail.includes(JSON.stringify(value))}`).toBe(`${label}: true`);
      }
    }
    const [bare] = programmesOnSale([
      { itinerary: [], quickFacts: {}, slug: "bare", status: "published", title: "Bare" },
    ]);
    expect(bare.facts.every(({ value }) => value === null)).toBe(true);
  });

  test("Reads each day's height from the itinerary and invents none", () => {
    const heights = heightByDay(TRAILS[0]).map(({ metres }) => metres);
    expect(heights).toHaveLength(14);
    expect(heights.slice(0, 4)).toEqual([null, null, 2500, 3750]);
    expect(Math.max(...heights)).toBe(5650);
  });
});
