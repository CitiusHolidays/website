import { describe, expect, test } from "bun:test";
import { TRAILS } from "./catalog.js";
import { programmesOnSale } from "./programmes.js";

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
      { quickFacts: {}, slug: "bare", status: "published", title: "Bare" },
    ]);
    expect(bare.facts.every(({ value }) => value === null)).toBe(true);
  });
});
