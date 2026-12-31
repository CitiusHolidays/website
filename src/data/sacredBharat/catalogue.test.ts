import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import sourceRecord from "../../../docs/sacred-bharat/catalogue-sources.json";
import { getCircuit, getSite, resolveSiteId, sitePoints } from "../../lib/sacredBharat/catalogue";
import { BADGES } from "./badges";
import { CIRCUITS } from "./circuits";
import { COLLECTIONS } from "./collections";
import { JOURNEY_NOTES } from "./journeyNotes";
import { LEVELS } from "./levels";
import { RENAMED_SITE_IDS, RETIRED_TRAILS } from "./savedIds";
import { SITE_DESCRIPTIONS } from "./siteDescriptions";
import { SITES } from "./sites";
import STATE_OUTLINES from "./stateOutlines.fixture.json";

const LONG_DASH = /[\u2013\u2014]/u;
const OUTSIDE_REFERENCE = /https?:\/\/|from ".*catalogue-sources/;
const siteIds = SITES.map(({ id }) => id);
const sorted = (ids: readonly string[]) => [...ids].sort();
const inCollection = (id: string) =>
  SITES.filter((site) => site.collections.some((collection) => collection === id));

/** Every id the first tracker could save, written out so that this cannot shrink with the code. */
const SAVED_TEMPLE_IDS =
  "akshardham ayodhya badrinath banke-bihari chitrakoot dakshineswar dwarka guruvayur haridwar jagannath kailash-mansarovar kamakhya kanchipuram kashi-vishwanath kedarnath konark mahakaleshwar mathura meenakshi nashik-panchavati prayagraj prem-mandir ramanathaswamy rameswaram siddhivinayak somnath sri-rangam tirupati ujjain vaishno-devi varanasi".split(
    " "
  );
const SAVED_TRAIL_IDS =
  "shiva-trail char-dham-trail ramayana-trail krishna-trail shakti-trail vishnu-trail sacred-rivers-trail moksha-cities-trail divine-south-trail himalayan-awakening-trail temple-architecture-trail bharat-explorer-trail".split(
    " "
  );

/** `ring` is a line of "longitude,latitude" points. */
const insideRing = (line: string, lon: number, lat: number) => {
  const ring = line.split(" ").map((point) => point.split(",").map(Number));
  let inside = false;
  for (const [index, [x, y]] of ring.entries()) {
    const [nextX, nextY] = ring[(index + 1) % ring.length];
    if (y > lat !== nextY > lat && lon < ((nextX - x) * (lat - y)) / (nextY - y) + x) {
      inside = !inside;
    }
  }
  return inside;
};

/** Within the state, or within about 6 km of it: the outlines are coarse and some temples are on the shore. */
const nearState = (state: string, lon: number, lat: number) => {
  const rings = new Map(Object.entries(STATE_OUTLINES)).get(state) ?? [];
  const steps = [-0.06, -0.03, 0, 0.03, 0.06];
  return steps.some((dx) =>
    steps.some((dy) => rings.some((ring) => insideRing(ring, lon + dx, lat + dy)))
  );
};

describe("The places", () => {
  test("Holds the agreed number of places, states and points", () => {
    expect(SITES).toHaveLength(182);
    expect(new Set(siteIds).size).toBe(182);
    expect(new Set(SITES.map(({ state }) => state)).size).toBe(26);
    expect(SITES.reduce((total, site) => total + sitePoints(site), 0)).toBe(16_360);
  });

  test("Lists each collection's places as many times as tradition does", () => {
    expect(Object.fromEntries(COLLECTIONS.map(({ id }) => [id, inCollection(id).length]))).toEqual({
      "ancestral-rites": 12,
      "arupadai-veedu": 6,
      "char-dham": 4,
      jain: 25,
      jyotirlinga: 12,
      kailash: 1,
      "pancha-bhoota": 5,
      regional: 76,
      "sapta-puri": 7,
      "shakti-peetha": 40,
      shiva: 46,
      south: 53,
      "uttarakhand-char-dham": 4,
    });
  });

  test("Puts every map point in the state it names", () => {
    const misplaced = SITES.filter(({ lat, lon, state }) => !nearState(state, lon, lat));
    expect(misplaced.map(({ id }) => id)).toEqual([]);
    // The check itself must be able to fail.
    expect(nearState("Kerala", 83.01, 25.311)).toBe(false);
  });

  test("Counts every southern Hindu temple as southern, and no other place", () => {
    const southern = new Set(["Andhra Pradesh", "Karnataka", "Kerala", "Tamil Nadu", "Telangana"]);
    for (const { collections, id, state } of SITES) {
      expect([id, collections.includes("south")]).toEqual([
        id,
        southern.has(state) && !collections.includes("jain"),
      ]);
    }
  });

  test("Describes every place and records where it was checked", () => {
    expect(sorted(Object.keys(SITE_DESCRIPTIONS))).toEqual(sorted(siteIds));
    expect(sorted(sourceRecord.sites.map(({ id }) => id))).toEqual(sorted(siteIds));
    for (const { id, note, sources, status } of sourceRecord.sites) {
      expect([id, sources.length > 0]).toEqual([id, true]);
      expect([id, status === "not-confirmed-officially" && !note]).toEqual([id, false]);
    }
    const written = [...Object.values(SITE_DESCRIPTIONS), ...CIRCUITS.map((c) => c.description)];
    expect(written.filter((text) => LONG_DASH.test(text))).toEqual([]);
  });

  test("Keeps the source record out of everything the browser or the server loads", () => {
    const loaded = ["sites", "siteDescriptions", "collections", "circuits", "badges", "savedIds"];
    for (const name of loaded) {
      expect(readFileSync(new URL(`./${name}.ts`, import.meta.url), "utf8")).not.toMatch(
        OUTSIDE_REFERENCE
      );
    }
  });
});

describe("Levels, badges and circuits", () => {
  test("Offers six levels, nineteen badges and twenty-one circuits, all within reach", () => {
    expect(LEVELS.map(({ minPoints }) => minPoints)).toEqual([0, 300, 1000, 2500, 5000, 9000]);
    expect(BADGES).toHaveLength(19);
    expect(new Set(BADGES.map(({ id }) => id)).size).toBe(19);
    expect(CIRCUITS).toHaveLength(21);
    expect(new Set(CIRCUITS.map(({ id }) => id)).size).toBe(21);
    for (const { rule } of BADGES) {
      if (rule.kind === "collection") {
        expect(rule.count).toBeLessThanOrEqual(inCollection(rule.collection).length);
      } else if (rule.kind === "places") {
        expect(rule.count).toBeLessThanOrEqual(SITES.length);
      } else {
        expect(getCircuit(rule.circuitId)?.siteIds).toHaveLength(7);
      }
    }
  });

  test("Names only real places, under today's ids", () => {
    const named = [
      ...CIRCUITS.flatMap((circuit) => circuit.siteIds),
      ...RETIRED_TRAILS.flatMap((trail) => trail.siteIds),
      ...Object.values(RENAMED_SITE_IDS),
      ...Object.keys(JOURNEY_NOTES),
    ];
    expect(named.filter((id) => !siteIds.includes(id))).toEqual([]);
    for (const { siteIds: stops } of CIRCUITS) {
      expect(new Set(stops).size).toBe(stops.length);
    }
  });

  test("Fills a whole-collection circuit with exactly that collection", () => {
    for (const [circuitId, collectionId] of [
      ["char-dham", "char-dham"],
      ["uttarakhand-char-dham", "uttarakhand-char-dham"],
      ["twelve-jyotirlingas", "jyotirlinga"],
      ["sapta-puri", "sapta-puri"],
      ["five-elements", "pancha-bhoota"],
      ["six-abodes-of-murugan", "arupadai-veedu"],
      ["kailash-mansarovar-yatra", "kailash"],
    ]) {
      expect(sorted(getCircuit(circuitId)?.siteIds ?? [])).toEqual(
        sorted(inCollection(collectionId).map(({ id }) => id))
      );
    }
  });
});

describe("Ids saved by the first tracker", () => {
  test("Still open a place, and two names for one place open the same one", () => {
    expect(SAVED_TEMPLE_IDS.filter((id) => resolveSiteId(id) === null)).toEqual([]);
    expect(resolveSiteId("ujjain")).toBe("mahakaleshwar");
    expect(resolveSiteId("mahakaleshwar")).toBe("mahakaleshwar");
    expect(new Set(SAVED_TEMPLE_IDS.map(resolveSiteId)).size).toBe(28);
    expect(getSite("rameswaram")?.id).toBe("ramanathaswamy");
    expect(resolveSiteId("not-a-place")).toBeNull();
    expect(resolveSiteId("constructor")).toBeNull();
  });

  test("Still open every trail, as its twin circuit or under its old name", () => {
    expect(sorted(RETIRED_TRAILS.map(({ id }) => id))).toEqual(sorted(SAVED_TRAIL_IDS));
    for (const { id, name, replacedBy, siteIds: stops } of RETIRED_TRAILS) {
      const circuit = getCircuit(id);
      expect(sorted(circuit?.siteIds ?? [])).toEqual(sorted(stops));
      expect(circuit).toMatchObject(
        replacedBy ? { id: replacedBy, retired: false } : { id, name, retired: true }
      );
    }
    expect(getCircuit("not-a-trail")).toBeNull();
  });
});
