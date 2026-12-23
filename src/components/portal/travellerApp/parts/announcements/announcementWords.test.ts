import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import {
  appMoment,
  audienceLine,
  goesTo,
  messageProblem,
  reachLine,
  refusedWords,
  whoMissesIt,
} from "./announcementWords";

/** The engine picks the word between them. */
const DAY_AND_TIME = /^19 dec(,| at) 11:20 am$/;
const reach = (recipientCount: number, withAppCount: number) => ({ recipientCount, withAppCount });

describe("How many people an announcement reaches, in words", () => {
  test("some, all, none and one of them have the app", () => {
    expect(goesTo(reach(178, 141))).toBe("This goes to 178 people; 141 have the app.");
    expect(goesTo(reach(178, 178))).toBe("This goes to 178 people; all of them have the app.");
    expect(goesTo(reach(1200, 0))).toBe("This goes to 1,200 people; none of them has the app.");
    expect(goesTo(reach(1, 1))).toBe("This goes to 1 person; they have the app.");
    expect(reachLine(reach(178, 141))).toBe("141 have the app and see it there. 37 do not.");
    expect(reachLine(reach(3, 1))).toBe("1 has the app and sees it there. 2 do not.");
  });

  test("who misses it for now, and nobody when all have the app", () => {
    expect(whoMissesIt(reach(178, 178))).toBeNull();
    expect(whoMissesIt(reach(178, 141))).toStartWith("The other 37 see it only after joining");
    expect(whoMissesIt(reach(2, 1))).toStartWith("The other one sees it");
    expect(whoMissesIt(reach(5, 0))).toStartWith("They see it");
  });

  test("the groups are counted, with the people in none, and only when the numbers fit", () => {
    const groups = [
      { code: "SRI-A", count: 92 },
      { code: "SRI-B", count: 86 },
      { code: "SRI-C", count: 0 },
    ];
    expect(audienceLine(null, 178, groups)).toBe("Whole trip: 92 in SRI-A and 86 in SRI-B");
    expect(audienceLine(null, 180, groups)).toBe(
      "Whole trip: 92 in SRI-A, 86 in SRI-B and 2 in no group"
    );
    expect(audienceLine(null, 177, groups)).toBe("Whole trip");
    expect(audienceLine(null, 177, null)).toBe("Whole trip");
    expect(audienceLine({ code: "SRI-B", id: "b" }, 86, null)).toBe("Only SRI-B");
  });
});

test("a message is refused empty or over the server's limit, spaces around it left out", () => {
  expect(messageProblem(" \n ")).toBe("Write the message.");
  expect(messageProblem(`  ${"a".repeat(4000)}  `)).toBe("");
  expect(messageProblem("a".repeat(5001))).toBe("This is 1,001 characters too long.");
});

test("a refusal is said in words, never as a code", () => {
  const list = "The list of travellers changed: this would now go to 179. Check it and send again";
  expect(refusedWords(new ConvexError(list))).toBe(`${list}.`);
  expect(refusedWords(new ConvexError("APP_PILOT_OFF"))).not.toContain("PILOT");
  expect(refusedWords(new ConvexError("FORBIDDEN"))).not.toContain("FORBIDDEN");
  expect(refusedWords(new Error("[CONVEX M(x)] Server Error"))).not.toContain("CONVEX");
});

test("the time under a message has its day unless it is today, as in the app", () => {
  const at = new Date(2026, 11, 19, 11, 20).getTime();
  expect(appMoment(at, "2026-12-19").toLowerCase()).toBe("11:20 am");
  expect(appMoment(at, "2026-12-22").toLowerCase()).toMatch(DAY_AND_TIME);
});
