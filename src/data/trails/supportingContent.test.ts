import { describe, expect, test } from "bun:test";
import { kailashMansarovarTrail } from "./kailashMansarovar.js";
import { sacredSites, yatraProfile } from "./supportingContent.js";

const metresIn = (text = "") =>
  [...text.matchAll(/([\d,]+)m\b/g)].map((match) => Number(match[1]?.replace(",", "")));

describe("The drawn route of the Kailash yatra", () => {
  test("every stop is drawn at the elevation its own text gives", () => {
    const drawn = Object.fromEntries(
      yatraProfile.flatMap((stop) => (stop.siteId ? [[stop.siteId, stop.metres]] : []))
    );
    const stated = Object.fromEntries(
      sacredSites
        .filter((site) => site.id !== "kailash")
        .map((site) => [site.id, metresIn(site.elevation)[0]])
    );
    expect(drawn).toEqual(stated);
  });

  test("the itinerary's altitudes are all on the line, in its order", () => {
    const stated = kailashMansarovarTrail.itinerary.flatMap((day) => metresIn(day.altitude));
    const heights = yatraProfile.map((stop) => stop.metres);
    let from = 0;
    for (const metres of new Set(stated.slice(0, stated.indexOf(5650)))) {
      const at = heights.indexOf(metres, from);
      expect(at).toBeGreaterThanOrEqual(from);
      from = at;
    }
    const wayDown = stated.slice(stated.indexOf(5650));
    expect(heights.slice(-wayDown.length - 2, -1).filter((metres) => metres !== 5400)).toEqual(
      wayDown
    );
  });

  test("the line stays below the peak nobody climbs", () => {
    expect(yatraProfile.some((stop) => stop.siteId === "kailash")).toBe(false);
    expect(Math.max(...yatraProfile.map((stop) => stop.metres))).toBe(5650);
  });
});
