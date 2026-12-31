import { describe, expect, test } from "bun:test";
import { CIRCUITS } from "@/data/sacredBharat/circuits";
import { SITES } from "@/data/sacredBharat/sites";
import { getSite } from "@/lib/sacredBharat/catalogue";
import { addressOf, filterFromAddress } from "./filter";
import { destinationOf } from "./PlannerScreen";
import { EMPTY_PASSPORT, type PassportSnapshot } from "./passportStore";
import { findPlaces, NO_FILTER, nextPlace, viewOf } from "./places";
import { howFar, visitDate } from "./words";

const AND_MORE = / and (\d+) more$/;
const site = (id: string) => {
  const found = getSite(id);
  if (!found) {
    throw new Error(`No place called ${id}`);
  }
  return found;
};
const passportOf = (visited: string[], planned: string[]): PassportSnapshot => ({
  ...EMPTY_PASSPORT,
  isOpen: true,
  planned: planned.map((itemId) => ({ itemId, itemType: "temple" })),
  visits: visited.map((templeId) => ({ templeId })),
});

describe("Finding a place", () => {
  test("Lists every place once, and finds each by its own name", () => {
    expect(new Set(findPlaces(NO_FILTER)).size).toBe(SITES.length);
    for (const { id, name } of SITES) {
      const found = findPlaces({ ...NO_FILTER, search: name.toUpperCase() }).map((one) => one.id);
      expect(found).toContain(id);
    }
  });

  test("Puts a place named like the search before one that only mentions it", () => {
    expect(findPlaces({ ...NO_FILTER, search: "kedarnath" })[0].id).toBe("kedarnath");
    expect(findPlaces({ ...NO_FILTER, search: "no such place" })).toEqual([]);
  });

  test("Keeps a filter in the address, and ignores one we do not know", () => {
    const filter = { collection: "jain", search: "hill & lake", state: "Gujarat" } as const;
    const address = new URL(addressOf(filter), "https://citius.test");
    expect(filterFromAddress(address.searchParams)).toEqual(filter);
    expect(addressOf(NO_FILTER)).toBe("/sacred-bharat/places");
    const unknown = new URLSearchParams("collection=nope&state=Atlantis");
    expect(filterFromAddress(unknown)).toEqual(NO_FILTER);
  });
});

describe("What comes next", () => {
  test("Offers the first wish that was not visited, or else the nearest place", () => {
    const planned = viewOf(passportOf(["kedarnath"], ["kedarnath", "udupi"]));
    expect(planned.wishes.map(({ id }) => id)).toEqual(["udupi"]);
    expect(nextPlace(planned)?.id).toBe("udupi");
    expect(nextPlace(viewOf(passportOf(["kedarnath"], [])))?.id).toBe("tungnath");
    expect(
      nextPlace(
        viewOf(
          passportOf(
            SITES.map(({ id }) => id),
            []
          )
        )
      )
    ).toBeNull();
  });

  test("Says that a distance is a straight line", () => {
    expect(howFar(site("kedarnath"), site("tungnath"))).toBe(
      "About 31 km from Kedarnath Temple in a straight line."
    );
    expect(howFar(site("jagannath"), site("vimala"))).toBe("Next door to Jagannath Temple.");
  });

  test("Writes a date as exactly as it was given", () => {
    expect(["2024", "2024-05", "2024-05-07"].map(visitDate)).toEqual([
      "2024",
      "May 2024",
      "7 May 2024",
    ]);
  });
});

describe("The destination of an enquiry", () => {
  test("Names every stop that fits and counts the others", () => {
    expect(destinationOf([site("kedarnath"), site("udupi")])).toBe(
      "Kedarnath Temple, Sri Krishna Matha"
    );
    for (const count of [1, 5, 9, 12, 40, SITES.length]) {
      const text = destinationOf(SITES.slice(0, count));
      expect(text.length).toBeLessThanOrEqual(240);
      const left = Number(AND_MORE.exec(text)?.[1] ?? 0);
      const named = SITES.slice(0, count).filter(({ name }) => text.includes(name)).length;
      expect(named + left).toBeGreaterThanOrEqual(count);
    }
    const longest = CIRCUITS.map(({ siteIds }) => destinationOf(siteIds.map(site)).length);
    expect(Math.max(...longest)).toBeLessThanOrEqual(240);
  });
});
