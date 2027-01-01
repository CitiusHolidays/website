import { describe, expect, test } from "bun:test";
import { shiftCalendarDate } from "../referenceTimePolicy";
import { compareUrgency, type TripFacts, type TripStepName, tripSteps } from "./tripSteps";

const TODAY = "2026-12-31";
/** Ten people, everything done. */
const READY: TripFacts = {
  active: 10,
  confirmedPax: 10,
  everAdded: 10,
  hasHotel: true,
  hasTourManager: true,
  isEmptyGroup: false,
  mayFillRooms: false,
  mayIssueTickets: true,
  needsTickets: true,
  passportFilesBeingRead: 0,
  passportFilesDoubtful: 0,
  passportFilesFailed: 0,
  passportsAdded: 10,
  passportsCompared: 10,
  passportsExpiring: 0,
  passportsToCorrect: 0,
  passportsWithoutPicture: 0,
  roomToLookAt: 0,
  sheets: [],
  startDate: "2027-01-05",
  visasAsked: 0,
  visasDone: 10,
  visasNeeded: 10,
  visasRefused: 0,
  withoutTicket: 0,
  withRoom: 10,
};
const steps = (facts: Partial<TripFacts>) => tripSteps({ ...READY, ...facts }, TODAY);
const one = (name: TripStepName, facts: Partial<TripFacts>) =>
  steps(facts).find(({ step }) => step === name);

describe("Trip steps", () => {
  test("Each step is due the owner's number of days before departure", () => {
    expect(
      steps({ startDate: "2027-03-31" }).map(({ daysLate, dueDate, step }) => [
        step,
        dueDate,
        daysLate,
      ])
    ).toEqual([
      ["passports", "2027-03-01", -60],
      ["compare", "2027-03-03", -62],
      ["visas", "2027-03-17", -76],
      ["tickets", "2027-03-17", -76],
      ["rooms", "2027-03-21", -80],
      ["tourManager", "2027-03-24", -83],
    ]);
    expect(steps({}).every(({ state }) => state === "done")).toBe(true);
  });

  test("Five days before departure a missing tour manager is two days late", () => {
    expect(one("tourManager", { hasTourManager: false })).toMatchObject({
      daysLate: 2,
      needs: [{ code: "tour_manager_to_choose", count: 1 }],
      state: "needs_person",
    });
  });

  test.each([undefined, null, "", "05/01/2027", "2027-02-30"])(
    "Without a real start date (%p) the one step is adding it",
    (startDate) => {
      expect(steps({ startDate })).toEqual([
        {
          daysLate: null,
          done: 0,
          dueDate: null,
          needs: [{ code: "dates_to_add", count: 1 }],
          state: "needs_person",
          step: "dates",
          total: 1,
          underWay: [],
        },
      ]);
    }
  );

  test("Nobody needs a visa: there is no visa step", () => {
    expect(one("visas", { visasDone: 0, visasNeeded: 0 })).toBeUndefined();
  });

  test("Visas asked for wait by themselves; refused ones and new ones need a person", () => {
    const early = { startDate: shiftCalendarDate(TODAY, 14) };
    expect(one("visas", { ...early, visasAsked: 4, visasDone: 6 })).toMatchObject({
      needs: [],
      state: "under_way",
      underWay: [{ code: "visas_asked", count: 4 }],
    });
    expect(one("visas", { ...early, visasAsked: 4, visasDone: 1, visasRefused: 2 })).toMatchObject({
      needs: [
        { code: "visas_to_ask", count: 3 },
        { code: "visas_refused", count: 2 },
      ],
      state: "needs_person",
    });
  });

  test("Files in hand are not asked for again, and a doubtful one needs a person", () => {
    const missing = { passportsAdded: 6, passportsCompared: 6 };
    expect(one("passports", { ...missing, passportFilesBeingRead: 4 })).toMatchObject({
      needs: [],
      state: "under_way",
    });
    expect(
      one("passports", { ...missing, passportFilesBeingRead: 2, passportFilesDoubtful: 1 })
    ).toMatchObject({
      needs: [
        { code: "passports_doubtful", count: 1 },
        { code: "passports_to_add", count: 1 },
      ],
      state: "needs_person",
    });
  });

  test("A file that could not be read is one need, not also a missing passport", () => {
    expect(
      one("passports", { passportFilesFailed: 1, passportsAdded: 8, passportsCompared: 8 })?.needs
    ).toEqual([
      { code: "passport_files_failed", count: 1 },
      { code: "passports_to_add", count: 1 },
    ]);
  });

  test("People booked but not added yet still need a passport, cancelled people do not", () => {
    const facts = { passportsAdded: 7, passportsCompared: 7 };
    expect(one("passports", { ...facts, active: 7, everAdded: 7 })?.needs).toEqual([
      { code: "passports_to_add", count: 3 },
    ]);
    // Ten were added and three of them cancelled.
    expect(one("passports", { ...facts, active: 7 })?.state).toBe("done");
  });

  test("Work far ahead is later, but what waits for a person already is not", () => {
    const far = { startDate: "2027-06-30" };
    expect(one("tourManager", { ...far, hasTourManager: false })?.state).toBe("later");
    expect(one("passports", { ...far, passportsAdded: 0, passportsCompared: 0 })?.state).toBe(
      "later"
    );
    expect(one("compare", { ...far, passportsCompared: 4 })).toMatchObject({
      needs: [{ code: "passports_to_compare", count: 6 }],
      state: "needs_person",
    });
    // Due in exactly fourteen days, and in fifteen.
    expect(one("tourManager", { hasTourManager: false, startDate: "2027-01-21" })?.state).toBe(
      "needs_person"
    );
    expect(one("tourManager", { hasTourManager: false, startDate: "2027-01-22" })?.state).toBe(
      "later"
    );
  });

  test("Everybody without a room is in the one number, whatever the reason", () => {
    expect(one("rooms", { withRoom: 6 })).toMatchObject({
      needs: [{ code: "people_without_room", count: 4 }],
      state: "needs_person",
    });
  });

  test("A trip that waits for its button offers it, also when it leaves in half a year", () => {
    expect(
      one("rooms", { mayFillRooms: true, startDate: "2027-06-30", withRoom: 0 })
    ).toMatchObject({
      needs: [{ code: "rooms_to_fill", count: 10 }],
      state: "needs_person",
    });
    expect(one("rooms", { mayFillRooms: true })?.state).toBe("done");
  });

  test("Typed passports without a picture are asked for as pictures, not to be compared", () => {
    const facts = { passportsCompared: 2, passportsWithoutPicture: 6 };
    expect(one("passports", facts)?.needs).toEqual([
      { code: "passport_pictures_to_add", count: 6 },
    ]);
    expect(one("compare", facts)?.needs).toEqual([{ code: "passports_to_compare", count: 2 }]);
    // Four files in hand: one is the missing passport, three are pictures.
    expect(
      one("passports", { ...facts, passportFilesBeingRead: 4, passportsAdded: 9 })?.needs
    ).toEqual([{ code: "passport_pictures_to_add", count: 3 }]);
  });

  test("A group nobody is in, whose people are elsewhere on the trip, has no step and is not late", () => {
    const empty = { active: 0, confirmedPax: 100, everAdded: 0, passportsAdded: 0, withRoom: 0 };
    expect(steps({ ...empty, isEmptyGroup: true })).toEqual([]);
    expect(steps({ ...empty, isEmptyGroup: true, startDate: null })).toEqual([]);
    expect(steps(empty).some(({ daysLate }) => (daysLate ?? 0) > 0)).toBe(true);
  });

  test("A sheet that stopped half way needs a person, on any date and without one", () => {
    const sheets = [{ isIn: 250, state: "stopped", total: 608 } as const];
    for (const startDate of ["2027-01-05", "2027-06-30", null]) {
      expect(one("people", { sheets, startDate })).toMatchObject({
        done: 250,
        needs: [{ code: "sheet_stopped", count: 358 }],
        state: "needs_person",
        total: 608,
      });
    }
    expect(one("people", { sheets: [{ ...sheets[0], state: "under_way" }] })).toMatchObject({
      needs: [],
      state: "under_way",
      underWay: [{ code: "sheet_coming_in", count: 358 }],
    });
    expect(one("people", {})).toBeUndefined();
  });

  test("The list starts with the latest; no dates comes after what is due today", () => {
    const row = (jobCode: string, daysLate: number | null) => ({
      daysLate,
      jobCode,
      startDate: null,
      step: "rooms" as const,
    });
    expect(
      [row("soon", -1), row("undated", null), row("today", 0), row("late", 9)]
        .sort(compareUrgency)
        .map(({ jobCode }) => jobCode)
    ).toEqual(["late", "today", "undated", "soon"]);
  });
});

describe("What the daily reminders say, for as long as nobody sends them", () => {
  const { startDate } = READY;
  const on = (days: number, facts: Partial<TripFacts>, name: TripStepName) =>
    tripSteps({ ...READY, ...facts }, shiftCalendarDate(startDate ?? "", -days)).find(
      ({ step }) => step === name
    );

  test("Missing tickets are due 14 days before, and late after that", () => {
    const facts = { withoutTicket: 2 };
    expect(on(29, facts, "tickets")?.state).toBe("later");
    expect(on(14, facts, "tickets")).toMatchObject({ daysLate: 0, state: "needs_person" });
    expect(on(5, facts, "tickets")).toMatchObject({
      daysLate: 9,
      done: 8,
      needs: [{ code: "people_without_ticket", count: 2 }],
      state: "needs_person",
    });
    expect(on(5, { ...facts, needsTickets: false }, "tickets")).toBeUndefined();
  });

  test("For who may not issue tickets they are under way with Ticketing, the same number, not done", () => {
    const facts = { mayIssueTickets: false, withoutTicket: 2 };
    expect(on(29, facts, "tickets")).toMatchObject({ needs: [], state: "later", underWay: [] });
    for (const days of [28, 5]) {
      expect(on(days, facts, "tickets")).toMatchObject({
        daysLate: 14 - days,
        done: 8,
        needs: [],
        state: "under_way",
        underWay: [{ code: "waiting_for_ticketing", count: 2 }],
      });
    }
  });

  test("A visa that was asked for and is not back 14 days before is late, not under way", () => {
    const facts = { visasAsked: 4, visasDone: 6 };
    expect(on(14, facts, "visas")?.state).toBe("under_way");
    expect(on(13, facts, "visas")).toMatchObject({
      daysLate: 1,
      needs: [{ code: "visas_not_back", count: 4 }],
      state: "needs_person",
      underWay: [],
    });
  });

  test("A passport that expires too soon shows at once, however far away the trip is", () => {
    expect(on(200, { passportsExpiring: 1 }, "compare")).toMatchObject({
      needs: [{ code: "passports_expiring", count: 1 }],
      state: "needs_person",
    });
  });
});
