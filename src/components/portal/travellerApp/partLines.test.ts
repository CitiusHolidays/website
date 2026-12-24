import { describe, expect, test } from "bun:test";
import { partLines, type TravellerAppSummary, usingAppLine } from "./partLines";

/** The trip in the drawings. */
const TRIP: TravellerAppSummary = {
  announcements: { lastSentAt: new Date(2026, 11, 19, 16, 5).getTime(), more: false, sent: 2 },
  checklist: { behind: 91, published: true, started: true },
  contacts: { hidden: 1, shown: 5 },
  dayPlan: { draftChanges: 3, drafts: 1, firstDrafts: 0, groupsWithOwnPlan: 1, version: 3 },
  destination: { published: true, title: "Kashmir" },
  feedback: { closed: false, opensOn: "2027-01-18" },
  flights: { clashing: 0, groups: 2, without: 7 },
  groups: 2,
  invites: { ready: 3 },
  photo: { groupsWithOwnPhoto: 0, trip: true },
  shownToTravellers: true,
  travelling: 178,
  usingApp: 141,
};
const TODAY = "2026-12-22";
const lines = (trip: Partial<TravellerAppSummary>, today = TODAY) =>
  partLines({ ...TRIP, ...trip }, today);

describe("The line under each part", () => {
  test("Says what the drawing says, with a dot only where someone has work to do", () => {
    expect(lines({})).toEqual({
      announcements: { text: "2 sent, last on 19/12/2026" },
      checklist: { attention: true, text: "91 travellers behind" },
      contacts: { text: "5 shown, 1 hidden" },
      "day-plan": { text: "Draft changes 3 things" },
      destination: { text: "Kashmir, published" },
      feedback: { text: "Opens on 18/01/2027" },
      "hotels-flights": { attention: true, text: "7 travellers have no flight" },
      invites: { text: "3 ready to invite" },
      photo: { text: "One photo, both groups" },
    });
  });

  test("A trip nobody has touched yet asks for nothing", () => {
    const fresh = lines({
      announcements: { lastSentAt: null, more: false, sent: 0 },
      checklist: { behind: null, published: false, started: false },
      contacts: { hidden: 0, shown: 0 },
      dayPlan: { draftChanges: 0, drafts: 0, firstDrafts: 0, groupsWithOwnPlan: 0, version: 0 },
      destination: null,
      feedback: { closed: false, opensOn: null },
      flights: { clashing: 0, groups: 0, without: 178 },
      invites: { ready: 0 },
      photo: { groupsWithOwnPhoto: 0, trip: false },
    });
    expect(Object.values(fresh).some((line) => "attention" in line)).toBe(false);
    expect(Object.values(fresh).map(({ text }) => text)).toEqual([
      "None sent",
      "Not started",
      "None added",
      "No plan yet",
      "None chosen",
      "Needs the trip's dates",
      "No flights yet",
      "Nobody ready to invite",
      "No photo chosen",
    ]);
  });

  const plan = { draftChanges: 0, drafts: 0, firstDrafts: 0, groupsWithOwnPlan: 0, version: 0 };
  test.each([
    [{ draftChanges: 1, drafts: 1, version: 1 }, "Draft changes 1 thing"],
    [{ drafts: 1, version: 2 }, "Draft, nothing changed yet"],
    [{ drafts: 1, firstDrafts: 1 }, "Draft, not published yet"],
    [{ drafts: 1, firstDrafts: 1, version: 2 }, "Group draft, not published yet"],
    [{ groupsWithOwnPlan: 1, version: 3 }, "Version 3, published"],
    [{ groupsWithOwnPlan: 1 }, "1 group has a plan"],
    [{ groupsWithOwnPlan: 2 }, "2 groups have a plan"],
  ])("Day plan %o: %s", (dayPlan, text) => {
    expect(lines({ dayPlan: { ...plan, ...dayPlan } })["day-plan"]).toEqual({ text });
  });

  test.each([
    [0, true, 0, "One photo"],
    [1, true, 0, "One photo"],
    [3, true, 0, "One photo, all 3 groups"],
    [3, true, 1, "Trip photo, 1 with its own"],
    [3, true, 2, "Trip photo, 2 with their own"],
    [3, false, 1, "1 of 3 groups has one"],
    [3, false, 2, "2 of 3 groups have one"],
  ])("Photo, %p groups, trip %p, own %p: %s", (groups, trip, groupsWithOwnPhoto, text) => {
    expect(lines({ groups, photo: { groupsWithOwnPhoto, trip } }).photo).toEqual({ text });
  });

  test("The photos of more groups than were looked at are not called all of them", () => {
    const photo = (trip: boolean) =>
      lines({ groups: 201, moreGroups: true, photo: { groupsWithOwnPhoto: 1, trip } }).photo;
    expect(photo(true)).toEqual({ text: "Trip photo, 201+ groups" });
    expect(photo(false)).toEqual({ text: "No trip photo, 201+ groups" });
  });

  test("Everything done, one person, and an uncountable trip never show a wrong number", () => {
    const done = { behind: 0, published: true, started: true };
    expect(lines({ checklist: done }).checklist).toEqual({ text: "Nobody is behind" });
    expect(lines({ checklist: { ...done, behind: 1 } }).checklist.text).toBe("1 traveller behind");
    expect(lines({ checklist: done, travelling: 0 }).checklist).toEqual({ text: "Published" });
    expect(lines({ checklist: { ...done, published: false } }).checklist.text).toBe(
      "Draft, not published yet"
    );
    const flights = (
      without: number | null,
      travelling: number | null = 178,
      clashing: number | null = without === null ? null : 0
    ) => lines({ flights: { clashing, groups: 1, without }, travelling })["hotels-flights"];
    expect(flights(0)).toEqual({ text: "Everyone has a flight" });
    expect(flights(0, 0)).toEqual({ text: "Flights added" });
    expect(flights(1)).toEqual({ attention: true, text: "1 traveller has no flight" });
    expect(flights(0, 178, 1)).toEqual({
      attention: true,
      text: "1 traveller has a booking clash",
    });
    expect(flights(0, 178, 2).text).toBe("2 travellers have a booking clash");
    expect(flights(7, 178, 2).text).toBe("7 with no flight, 2 with a booking clash");

    const large = { behind: null, published: true, started: true };
    expect(flights(null, null)).toEqual({ text: "Flights added" });
    expect(lines({ checklist: large }).checklist).toEqual({ text: "Published" });
    expect(lines({ invites: { ready: null } }).invites.text).toBe("Too many travellers to count");
    const { lastSentAt } = TRIP.announcements;
    expect(lines({ announcements: { lastSentAt, more: true, sent: 25 } }).announcements.text).toBe(
      "More than 25 sent, last on 19/12/2026"
    );
    expect(lines({ contacts: { hidden: 0, shown: 2 } }).contacts.text).toBe("2 shown");
    expect(lines({ destination: { published: false, title: "Kashmir" } }).destination.text).toBe(
      "Kashmir, draft"
    );
  });

  test("Feedback is open from its day on, unless it was closed or nobody sees the trip", () => {
    const feedback = { closed: false, opensOn: "2027-01-18" };
    expect(lines({ feedback }, "2027-01-17").feedback.text).toBe("Opens on 18/01/2027");
    expect(lines({ feedback }, "2027-01-18").feedback.text).toBe("Open");
    expect(lines({ feedback, shownToTravellers: false }, "2027-01-18").feedback.text).toBe(
      "Travellers cannot see it yet"
    );
    expect(lines({ feedback: { ...feedback, closed: true } }, "2027-01-18").feedback.text).toBe(
      "Closed"
    );
  });

  test("Under the switch: how many use the app", () => {
    const using = (usingApp: number | null, travelling: number | null) =>
      usingAppLine({ ...TRIP, travelling, usingApp });
    expect(using(141, 178)).toBe("141 of 178 use the app");
    expect(using(1, 178)).toBe("1 of 178 uses the app");
    expect(using(0, 0)).toBe("No travellers yet");
    expect(using(null, null)).toBe("Too many travellers to count");
  });
});
