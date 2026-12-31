import { describe, expect, test } from "bun:test";
import { CIRCUITS } from "@/data/sacredBharat/circuits";
import { COLLECTIONS } from "@/data/sacredBharat/collections";
import { RENAMED_SITE_IDS } from "@/data/sacredBharat/savedIds";
import { SITES } from "@/data/sacredBharat/sites";
import { computeProgressSummary } from "../../../convex/lib/sacredBharatScoring";
import { levelForPoints, MAX_POINTS, scorePassport } from "./scoring";

const collectionCount = (ids: string[], collection: string) =>
  scorePassport(ids).collections.find(({ id }) => id === collection)?.visited;
const earned = (ids: string[]) =>
  scorePassport(ids).badges.flatMap((badge) => (badge.earned ? [badge.id] : []));

/** A small seeded generator, so a failure can be repeated. */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

describe("Passport points", () => {
  test("Scores a place once, at its best collection, and counts it in all of them", () => {
    // Rameswaram: Char Dham 150, Jyotirlinga 120, Shiva 85, ancestral rites 80, South 70.
    const ids = ["ramanathaswamy"];
    expect(scorePassport(ids).points).toBe(150);
    for (const id of ["char-dham", "jyotirlinga", "shiva", "ancestral-rites", "south"]) {
      expect(collectionCount(ids, id)).toBe(1);
    }
    expect(collectionCount(ids, "jain")).toBe(0);
  });

  test("Follows the agreed value of each collection", () => {
    const worth = Object.entries({
      akshardham: 65,
      ekambareswarar: 85,
      gangotri: 100,
      haridwar: 110,
      "jain-dilwara": 100,
      "kailash-mansarovar": 250,
      kamakhya: 100,
      kapaleeswarar: 85,
      palani: 85,
      siddhpur: 80,
      somnath: 120,
      udupi: 70,
    });
    for (const [id, points] of worth) {
      expect([id, scorePassport([id]).points]).toEqual([id, points]);
    }
  });

  test("Reads Ujjain and Mahakaleshwar, and other old names, as one place", () => {
    expect(scorePassport(["ujjain", "mahakaleshwar"])).toMatchObject({
      placeCount: 1,
      points: 120,
      siteIds: ["mahakaleshwar"],
    });
    expect(scorePassport(["rameswaram", "varanasi", "kashi-vishwanath"])).toMatchObject({
      placeCount: 2,
      points: 270,
    });
  });

  test("Ignores ids that are not ours", () => {
    expect(scorePassport(["not-a-temple", "", "toString"])).toMatchObject({
      placeCount: 0,
      points: 0,
    });
  });

  test("Gives no extra points for a finished circuit", () => {
    expect(scorePassport(["badrinath", "dwarka", "jagannath", "ramanathaswamy"]).points).toBe(600);
  });

  test("Reaches the maximum, the top level and every badge with every place", () => {
    const everything = scorePassport(SITES.map(({ id }) => id));
    expect(everything.points).toBe(16_360);
    expect(MAX_POINTS).toBe(16_360);
    expect(everything.level.id).toBe("journey-ambassador");
    expect(everything.nextLevel).toBeNull();
    expect(everything.badges.every((badge) => badge.earned)).toBe(true);
  });
});

describe("Levels", () => {
  test("Change exactly at their thresholds", () => {
    const levelAt = (points: number) => levelForPoints(points).level.id;
    expect([0, 299, 300, 999, 1000, 2499, 2500, 4999, 5000, 8999, 9000].map(levelAt)).toEqual([
      "first-step",
      "first-step",
      "yatri",
      "yatri",
      "tirtha-explorer",
      "tirtha-explorer",
      "sacred-trails-navigator",
      "sacred-trails-navigator",
      "pilgrimage-trailblazer",
      "pilgrimage-trailblazer",
      "journey-ambassador",
    ]);
    expect(levelForPoints(300).next?.id).toBe("tirtha-explorer");
  });
});

describe("Badges", () => {
  test("Come with the last place they need and not before", () => {
    const trail = CIRCUITS.find(({ id }) => id === "madhya-pradesh-shiva")?.siteIds ?? [];
    expect(earned(trail.slice(1))).not.toContain("mp-shiva-trail");
    expect(earned([...trail])).toContain("mp-shiva-trail");
    expect(earned([])).toEqual([]);
    expect(earned(["prem-mandir"])).toEqual(["first-stamp"]);
    // The old id for Mahakaleshwar still completes it.
    expect(earned([...trail.filter((id) => id !== "mahakaleshwar"), "ujjain"])).toContain(
      "mp-shiva-trail"
    );
  });
});

describe("Any passport", () => {
  test("Scores the same as a plain recount, in any order, on the website and the server", () => {
    const worth = new Map<string, number>(COLLECTIONS.map(({ id, points }) => [id, points]));
    const pool = [...SITES.map(({ id }) => id), ...Object.keys(RENAMED_SITE_IDS), "nowhere"];
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = randomFrom(seed * 7919);
      const ids = Array.from({ length: random(260) }, () => pool[random(pool.length)]);
      const places = new Set(ids.map((id) => RENAMED_SITE_IDS[id] ?? id));
      let points = 0;
      const counts = new Map<string, number>();
      for (const site of SITES) {
        if (places.has(site.id)) {
          let best = 0;
          for (const collection of site.collections) {
            best = Math.max(best, worth.get(collection) ?? 0);
            counts.set(collection, (counts.get(collection) ?? 0) + 1);
          }
          points += best;
        }
      }
      const passport = scorePassport(ids);
      expect([seed, passport.points]).toEqual([seed, points]);
      expect(scorePassport([...ids].reverse()).points).toBe(points);
      expect(computeProgressSummary(ids).score).toBe(points);
      for (const { id, visited } of passport.collections) {
        expect([seed, id, visited]).toEqual([seed, id, counts.get(id) ?? 0]);
      }
    }
  });
});
