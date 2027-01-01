import { describe, expect, test } from "bun:test";
import { tripSteps as serverSteps, type TripFacts } from "../../../convex/crm/lib/tripSteps";
import {
  allItems,
  type Departure,
  dayRange,
  dueWords,
  groupLabel,
  headline,
  isReady,
  peopleWords,
  personName,
  type TripReader,
  tripCount,
  tripHead,
  tripPeople,
  tripSteps,
  waitingPassportsStay,
} from "./tripNeeds";

const TODAY = "2027-01-04";
const HEAD: TripReader = {
  canChooseTourManager: true,
  canEdit: true,
  canTakePassports: true,
  readsExpiry: true,
  readsPassports: true,
  seesHotels: true,
  seesManagers: true,
  seesPayment: true,
  seesRooming: true,
  seesVisas: true,
};
const NOTHING: TripFacts = {
  active: 0,
  confirmedPax: 38,
  everAdded: 0,
  hasHotel: true,
  hasTourManager: false,
  isEmptyGroup: false,
  mayFillRooms: false,
  mayIssueTickets: false,
  needsTickets: false,
  passportFilesBeingRead: 0,
  passportFilesDoubtful: 0,
  passportFilesFailed: 0,
  passportsAdded: 0,
  passportsCompared: 0,
  passportsExpiring: 0,
  passportsToCorrect: 0,
  passportsWithoutPicture: 0,
  roomToLookAt: 0,
  sheets: [],
  startDate: "2027-02-12",
  visasAsked: 0,
  visasDone: 0,
  visasNeeded: 0,
  visasRefused: 0,
  withoutTicket: 0,
  withRoom: 0,
};
const EVERYBODY = { active: 38, everAdded: 38, passportsAdded: 38, visasNeeded: 38 };

/** The server's own rules make the steps, so a change there that these words do not follow fails here. */
function departure(changes: Partial<TripFacts>, more: Partial<Departure> = {}): Departure {
  const facts = { ...NOTHING, ...changes };
  // SAFETY: Made-up ids; nothing here reads a database.
  const jobCardId = "trip1" as Departure["jobCardId"];
  return {
    batchCode: "",
    batchReference: "",
    bookedPax: facts.confirmedPax,
    canAddPassports: true,
    canReadPassports: true,
    canSetDates: true,
    childrenToSettle: 0,
    clientName: "Tarang Textiles",
    confirmedPax: facts.confirmedPax,
    counting: false,
    daysToGo: 39,
    destination: "Tbilisi",
    emptyGroup: false,
    endDate: "2027-02-18",
    extraBeds: 0,
    isMine: true,
    isPostponed: false,
    jobCardId,
    jobCode: "JC-1",
    operationsOwnerName: "",
    passportsRunningOut: [],
    startDate: facts.startDate ?? null,
    status: "Open",
    steps: serverSteps(facts, TODAY),
    tourManagerName: "",
    travelBatchId: null,
    travellers: facts.active,
    trip: null,
    visasOnArrival: 0,
    withoutPassport: [],
    withoutRoom: [],
    ...more,
  };
}
const words = (trip: Departure, reader = HEAD) =>
  tripSteps(trip, reader).map(({ mark, text }) => `${mark} ${text}`);

describe("What a trip still needs", () => {
  test("a new trip waits for its passports, and everything else waits for them", () => {
    expect(words(departure({ visasNeeded: 0 }))).toEqual([
      "act Waiting for its passports",
      "wait After the passports are read",
      "wait After the passports are in",
      "wait Filled when the passports are in",
      "wait No tour manager yet",
    ]);
  });

  test("doubtful passports come first, and comparing waits until there is time", () => {
    const trip = departure({
      ...EVERYBODY,
      active: 35,
      everAdded: 35,
      passportFilesDoubtful: 3,
      passportsAdded: 35,
      visasNeeded: 35,
    });
    expect(words(trip).slice(0, 2)).toEqual([
      "act 3 passports need you",
      "todo 35 passports to compare",
    ]);
    const items = allItems([trip], HEAD, TODAY);
    expect(headline(items, HEAD)).toBe("1 thing needs you");
    expect(tripHead(trip, HEAD, TODAY)).toMatchObject({ more: 0, text: "3 passports need you" });
  });

  test("past its day, comparing needs a person and says how late it is", () => {
    const trip = departure({ ...EVERYBODY, startDate: "2027-01-30" });
    const compare = tripSteps(trip, HEAD).find(({ kind }) => kind === "compare");
    expect(compare).toMatchObject({ late: true, mark: "act", text: "38 passports to compare" });
    expect(compare && dueWords(compare, TODAY)).toBe("2 days late");
  });

  test("a trip with everything is ready, and only then", () => {
    const all = { ...EVERYBODY, passportsCompared: 38, visasDone: 38, withRoom: 38 };
    expect(isReady(departure(all), HEAD, TODAY)).toBe(false);
    const led = departure({ ...all, hasTourManager: true }, { tourManagerName: "Ritu Sondhvi" });
    expect(words(led)).toEqual([
      "done All 38 are in",
      "done All compared",
      "done All granted",
      "done Everybody has a room",
      "done Ritu Sondhvi",
    ]);
    expect(isReady(led, HEAD, TODAY)).toBe(true);
    expect(isReady({ ...led, childrenToSettle: 1 }, HEAD, TODAY)).toBe(false);
  });

  test("one or two people are named, and capitals from a passport are put in ordinary letters", () => {
    const trip = departure({
      ...EVERYBODY,
      passportsAdded: 36,
      passportsCompared: 36,
      withRoom: 37,
    });
    const named = {
      ...trip,
      withoutPassport: ["ASHA D'SOUZA-RAO", "Dev Nair"],
      withoutRoom: ["K. IYER"],
    };
    expect(words(named)).toContain("act Asha D'Souza-Rao and Dev Nair have no passport yet");
    expect(words(named)).toContain("act K. Iyer has no room");
    expect(words(trip)).toContain("act 2 people have no passport yet");
    expect(personName("Ravi van der Berg")).toBe("Ravi van der Berg");
  });

  test("a trip where everybody gets the visa on arrival says so", () => {
    const trip = departure({ ...EVERYBODY, visasDone: 38 });
    expect(words(trip)).toContain("done All granted");
    expect(words({ ...trip, visasOnArrival: 38 })).toContain("done Visa on arrival");
  });

  test("a numbered travel batch is a group with that number, and a named one keeps its name", () => {
    expect(groupLabel("B02", "JC-1 / B02")).toBe("Group 2");
    expect(groupLabel("NORTH", "Dealers from the north")).toBe("Dealers from the north");
    expect(groupLabel("", "")).toBe("");
  });

  test("two people nobody has recorded as belonging together are asked about", () => {
    const trip = departure({ ...EVERYBODY, roomToLookAt: 2, withRoom: 38 });
    expect(words(trip)).toContain("act 2 people share a room, check that this is right");
  });

  const wordsOf = (group: Departure) =>
    Object.fromEntries(tripSteps(group, HEAD).map(({ kind, mark, text }) => [kind, [mark, text]]));

  test("a sheet that stopped half way is said, and nothing counts as all in while it stands", () => {
    const trip = departure({
      ...EVERYBODY,
      passportsCompared: 38,
      sheets: [{ isIn: 38, state: "stopped", total: 90 }],
    });
    const said = wordsOf(trip);
    expect(said.people).toEqual(["act", "The sheet stopped at 38 of 90"]);
    expect(said.passports).toEqual(["wait", "38 are in so far"]);
    expect(said.compare?.[0]).toBe("wait");
    expect(isReady(trip, HEAD, TODAY)).toBe(false);
  });

  test("a typed number without a picture asks for the picture, and there is nothing to compare", () => {
    const said = wordsOf(departure({ ...EVERYBODY, passportsWithoutPicture: 38 }));
    expect(said.passports).toEqual(["todo", "38 numbers are typed, their pictures are missing"]);
    expect(said.compare).toEqual(["wait", "After their pictures are in"]);
    const partly = wordsOf(
      departure({ ...EVERYBODY, passportsAdded: 30, passportsWithoutPicture: 12 })
    );
    expect(partly.passports?.[1]).toBe("8 people have no passport yet, 12 more have no picture");
  });

  test("rooms that wait for the button say so, and tickets are asked for in the last two weeks", () => {
    const rooms = wordsOf(departure({ ...EVERYBODY, mayFillRooms: true }));
    expect(rooms.rooms).toEqual(["act", "The rooms can be filled now"]);
    const tickets = { ...EVERYBODY, needsTickets: true, withoutTicket: 3 };
    expect(wordsOf(departure(tickets)).tickets?.[0]).toBe("wait");
    const soon = wordsOf(departure({ ...tickets, startDate: "2027-01-15" }));
    expect(soon.tickets).toEqual(["other", "Waiting for Ticketing: 3 people have no ticket yet"]);
  });

  test("a missing ticket is Ticketing's work: the same number for both, and never Operations' own", () => {
    const facts = { ...EVERYBODY, needsTickets: true, withoutTicket: 12 };
    const late = { ...facts, passportsCompared: 38, startDate: "2027-01-10", withRoom: 38 };
    const trip = departure({ ...late, hasTourManager: true, visasDone: 38 }, { daysToGo: 6 });
    const ticketing = departure(
      { ...late, hasTourManager: true, mayIssueTickets: true, visasDone: 38 },
      { daysToGo: 6 }
    );
    const head = tripHead(trip, HEAD, TODAY);
    expect(head).toMatchObject({ late: false, mark: "other", more: 0 });
    expect(head.text).toBe("Waiting for Ticketing: 12 people have no ticket yet");
    expect(dueWords(head, TODAY)).toBe("8 days late");
    expect(headline(allItems([trip], HEAD, TODAY), HEAD)).toBe("Nothing needs you");
    expect(isReady(trip, HEAD, TODAY)).toBe(false);
    expect(tripHead(ticketing, HEAD, TODAY)).toMatchObject({
      late: true,
      mark: "act",
      text: "12 people have no ticket yet",
    });
    const withoutHotel = departure(
      { ...late, hasHotel: false, visasDone: 38, withRoom: 0 },
      { daysToGo: 6 }
    );
    expect(tripHead(withoutHotel, HEAD, TODAY).text).toBe("No hotel yet");
  });

  test("a trip still being counted and an empty group say no number and are not ready", () => {
    const counting = departure({}, { counting: true, steps: [] });
    expect(tripHead(counting, HEAD, TODAY).text).toBe("Still counting the people");
    expect(tripPeople(counting)).toBe("still counting");
    const empty = departure({}, { emptyGroup: true, steps: [] });
    expect(tripHead(empty, HEAD, TODAY).text).toBe("Nobody is in this group yet");
    expect([counting, empty].some((one) => isReady(one, HEAD, TODAY))).toBe(false);
    expect(allItems([counting, empty], HEAD, TODAY)).toEqual([]);
  });

  test("more people than the Job Card says is listed once for a trip with two groups", () => {
    const whole = { confirmedPax: 100, travellers: 608 };
    const items = allItems(
      [departure({}, { trip: whole }), departure({}, { trip: whole })],
      HEAD,
      TODAY
    );
    const people = items.filter(({ kind }) => kind === "people");
    expect(people.map(({ text }) => text)).toEqual(["608 people, but the Job Card says 100"]);
  });

  test("a list of trips says how many trips it has, and in how many groups", () => {
    const one = departure({});
    expect(tripCount([one])).toBe("1 trip");
    expect(tripCount([one, one], true)).toBe("More than 1 trip in 2 groups");
  });

  test("a trip says how many people it has, and how many of those agreed", () => {
    expect(peopleWords(0, 40)).toBe("40 people");
    expect(peopleWords(12, 40)).toBe("12 of 40 people");
    expect(peopleWords(608, 100)).toBe("608 people");
    expect(peopleWords(2581, 2581)).toBe("2,581 people");
  });

  test("a postponed trip asks for the new dates and nothing else", () => {
    const undated = departure({ ...EVERYBODY, startDate: null });
    expect(words(undated)).toEqual(["act The travel dates are missing"]);
    expect(words({ ...undated, isPostponed: true })).toEqual(["act Add the new dates"]);
  });

  test("choosing a tour manager is with somebody else for Operations staff", () => {
    const trip = departure({ ...EVERYBODY, startDate: "2027-01-12" });
    const staff = { ...HEAD, canChooseTourManager: false };
    expect(words(trip).at(-1)).toBe("act No tour manager yet");
    expect(words(trip, staff).at(-1)).toBe("other The Operations Head chooses the tour manager");
  });

  test("Ticketing has no list, and a trip it may look at says only what it may know", () => {
    const look = { ...HEAD, canEdit: false, readsPassports: false };
    const trip = departure({ ...EVERYBODY, visasAsked: 38 });
    const seen = {
      ...trip,
      steps: trip.steps.filter(({ step }) => step === "visas" || step === "tourManager"),
    };
    expect(allItems([seen], look, TODAY)).toEqual([]);
    expect(headline([], look)).toBe("Trips");
    expect(tripHead(seen, look, TODAY).text).toBe("38 visas not back yet");
  });

  test("a group that has left has nothing to get ready", () => {
    const away = departure(
      { startDate: "2027-01-02" },
      { daysToGo: -2, endDate: "2027-01-08", tourManagerName: "Ritu Sondhvi" }
    );
    expect(allItems([away], HEAD, TODAY)).toEqual([]);
    expect(tripHead(away, HEAD, TODAY).text).toBe("Away until 8 Jan with Ritu Sondhvi");
  });

  test("without Google Drive the passports are with somebody else", () => {
    const [passports] = tripSteps(departure({}), { ...HEAD, canTakePassports: false });
    expect(passports).toMatchObject({ mark: "other", text: "Waiting for Google Drive" });
  });

  test("dates are short", () => {
    expect(dayRange("2027-02-12", "2027-02-18")).toBe("12 to 18 Feb");
    expect(dayRange("2027-02-28", "2027-03-03")).toBe("28 Feb to 3 Mar");
    expect(dayRange(null, null)).toBe("No dates yet");
  });
});

test("Before people are deleted, the question speaks of waiting passports only when there are some", () => {
  const waits = departure({ ...EVERYBODY, passportFilesDoubtful: 1 });
  expect(waitingPassportsStay([departure(EVERYBODY)])).toBe("");
  expect(waitingPassportsStay([departure(EVERYBODY), waits])).toBe(
    " A passport that still waits for somebody to look at it stays under Passports. Take it off there."
  );
});
