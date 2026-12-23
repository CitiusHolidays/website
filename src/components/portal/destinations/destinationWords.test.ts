import { describe, expect, test } from "bun:test";
import {
  foundBy,
  placeNames,
  sectionsLabel,
  tripsFigure,
  tripsLabel,
  usedBy,
  whereTripsGo,
} from "./destinationWords";

const goingTo = (...destinations: string[]) => destinations.map((destination) => ({ destination }));
const guide = (title: string, matches: string[] = []) => ({
  draft: { intro: "", matches, sections: [], title },
});
const trips = (count: number) => Array.from({ length: count }, (_, index) => `JC/${index}`);

describe("where trips without a page go", () => {
  test("The most common places come first, by their first name", () => {
    expect(
      whereTripsGo(
        goingTo("Singapore", "Almaty, Kazakhstan", "Madurai & Rameswaram", "almaty", "Madurai")
      )
    ).toBe("Two go to Almaty, two to Madurai and one to Singapore.");
  });

  test("One trip is written as one", () => {
    expect(whereTripsGo(goingTo("Singapore"))).toBe("One goes to Singapore.");
  });

  test("Beyond three places the rest are counted, and an empty destination is said", () => {
    expect(whereTripsGo(goingTo("A", "B", "C", "D", "E", ""))).toBe(
      "One goes to A, one to B, one to C, two elsewhere and one has no destination yet."
    );
    expect(whereTripsGo(goingTo("", ""))).toBe("Two have no destination yet.");
  });
});

describe("a page in the list", () => {
  test("Places are written as names", () => {
    expect(placeNames(["kuala lumpur", "são paulo", "leh-ladakh"])).toBe(
      "Kuala Lumpur, São Paulo, Leh-Ladakh"
    );
  });

  test("It is found by its name or by a place it is for, whatever the case", () => {
    const list = [guide("Kashmir", ["srinagar"]), guide("Kerala", ["kochi"])];
    expect(foundBy(list, " SRIN ").map(({ draft }) => draft.title)).toEqual(["Kashmir"]);
    expect(foundBy(list, "ker").map(({ draft }) => draft.title)).toEqual(["Kerala"]);
    expect(foundBy(list, "")).toHaveLength(2);
  });

  test("A count the server stopped at is not given as exact", () => {
    const exact = { tripCount: 100 };
    const more = { moreTrips: true, tripCount: 101 };
    expect([{ tripCount: 1 }, { tripCount: 0 }, exact, more].map(tripsLabel)).toEqual([
      "1 trip",
      "0 trips",
      "100 trips",
      "101 or more trips",
    ]);
    expect([exact, more].map(tripsFigure)).toEqual(["100", "101+"]);
    expect(sectionsLabel(guide("Kashmir"))).toBe("0 of 8");
  });
});

describe("a page that is still in use", () => {
  test("Trips that this login does not open are counted beside the ones it names", () => {
    expect(usedBy({ tripCount: 2, trips: trips(2) })).not.toContain("more");
    expect(usedBy({ tripCount: 3, trips: trips(2) })).toContain(
      "One more trip uses it that your login does not open."
    );
    expect(usedBy({ tripCount: 5, trips: trips(2) })).toContain("Three more trips use it");
  });

  test("Past the count, the trips it names are never taken for all of them", () => {
    const more = { moreTrips: true, tripCount: 101 };
    expect(usedBy({ ...more, trips: trips(101) })).toContain("More trips use it than are listed");
    expect(usedBy({ ...more, trips: trips(100) })).not.toContain("One more trip");
    expect(usedBy({ ...more, trips: [] })).toStartWith("101 or more trips use this page");
  });

  test("With none of them open it says whom to ask", () => {
    expect(usedBy({ tripCount: 2, trips: trips(0) })).toBe(
      "2 trips use this page, but your login does not open their Job Cards. Ask someone who works on them to choose another page first."
    );
  });
});
