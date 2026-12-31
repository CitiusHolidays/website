import { describe, expect, test } from "bun:test";
import { resolveCanonicalTempleId } from "@/data/sacredBharat/templeAliases";
import { TRAILS as SACRED_BHARAT_TRAILS } from "@/data/sacredBharat/trails";
import { suggestNextJourneys } from "@/lib/sacredBharat/journeyPlanner";
import { computeProgress } from "@/lib/sacredBharat/scoring";
import {
  getTrailBySlug,
  getTrailSlugsForStaticParams,
  getTrailsForHub,
  groupTrailsForHub,
  TRAILS,
  toYoutubeEmbedUrl,
} from "../trails";

const NAMED_SEASON = /\b20(?:26|27)\b/;

const PUBLIC_TRAIL_SLUGS = [
  "kailash-mansarovar-14day",
  "kailash-aerial-3day",
  "kora-north-trail",
  "kora-east-trail",
  "kora-west-trail",
  "kora-south-trail",
  "sacred-festivals",
  "corporate-retreat",
];

const SACRED_BHARAT_TRAIL_SLUGS = [
  "shiva-trail",
  "char-dham-trail",
  "ramayana-trail",
  "krishna-trail",
  "shakti-trail",
  "vishnu-trail",
  "sacred-rivers-trail",
  "moksha-cities-trail",
  "divine-south-trail",
  "himalayan-awakening-trail",
  "temple-architecture-trail",
  "bharat-explorer-trail",
];

describe("Public trail catalog", () => {
  test("Preserves stable identifiers, order, and public static params", () => {
    expect(TRAILS.map((trail) => trail.slug)).toEqual(PUBLIC_TRAIL_SLUGS);
    expect(getTrailsForHub().map((trail) => trail.slug)).toEqual(PUBLIC_TRAIL_SLUGS);
    expect(getTrailSlugsForStaticParams()).toEqual(PUBLIC_TRAIL_SLUGS.map((slug) => ({ slug })));
    expect(getTrailBySlug("kailash-mansarovar-14day")?.title).toBe("Kailash Mansarovar Yatra");
  });

  test("Says the coming Kailash season is TBD instead of naming a year", () => {
    const published = TRAILS.filter((trail) => trail.status === "published");
    expect(published.map((trail) => trail.season)).toEqual(["Dates TBD", "Dates TBD"]);
    for (const trail of published) {
      const [batch] = trail.departures.batches;
      expect(batch.name).toContain("TBD");
      expect(batch.dates[0]).toContain("June to September, dates TBD");
    }
    const [kailash] = groupTrailsForHub(getTrailsForHub());
    expect(kailash.label).toBe("Kailash Mansarovar, dates TBD");
    expect(JSON.stringify([TRAILS, kailash.label])).not.toMatch(NAMED_SEASON);
  });

  test("Preserves hub group ordering and URL helper behavior", () => {
    expect(groupTrailsForHub(getTrailsForHub()).map((group) => group.id)).toEqual([
      "kailash-mansarovar",
      "kora-routes",
      "special-programs",
    ]);
    expect(toYoutubeEmbedUrl("https://youtu.be/abc123?t=1")).toBe(
      "https://www.youtube.com/embed/abc123"
    );
    expect(toYoutubeEmbedUrl("https://www.youtube.com/watch?v=xyz789")).toBe(
      "https://www.youtube.com/embed/xyz789"
    );
  });
});

describe("Sacred Bharat trails", () => {
  test("Preserves catalog order, aliases, scoring, and Journey Planner inputs", () => {
    expect(SACRED_BHARAT_TRAILS.map((trail) => trail.slug)).toEqual(SACRED_BHARAT_TRAIL_SLUGS);
    expect(resolveCanonicalTempleId("rameswaram")).toBe("ramanathaswamy");
    expect(resolveCanonicalTempleId("varanasi")).toBe("kashi-vishwanath");

    const progress = computeProgress(["rameswaram", "ramanathaswamy", "varanasi"]);
    expect(progress.templeCount).toBe(2);
    expect(progress.score).toBe(
      progress.templePointsTotal + progress.trailBonusTotal + progress.challengeBonusTotal
    );

    expect(
      suggestNextJourneys([], { limit: 4, trailSlug: "char-dham-trail" }).map(
        (plan) => plan.temple.id
      )
    ).toEqual(["badrinath", "jagannath", "ramanathaswamy", "dwarka"]);
  });
});
