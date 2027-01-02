import { describe, expect, test } from "bun:test";
import type { TripFacts } from "../../../convex/crm/lib/tripSteps";
import {
  type Departure,
  dueWords,
  listedNeeds,
  TRIP_CASES,
  type TripReader,
  tripHead,
  tripThing,
} from "./tripNeeds";
import { departure, EVERYBODY, HEAD, TODAY } from "./tripNeeds.fixture";
import { headline, stepsHeading, toDoList, tripLine, tripsWaiting, tripToDo } from "./tripToDo";

const TYPED: TripReader = { ...HEAD, canTakePassports: false, readingOff: true };
/** Nothing left to do, so a test shows only what it takes away. */
const READY = {
  ...EVERYBODY,
  hasTourManager: true,
  passportsCompared: 38,
  visasDone: 38,
  withRoom: 38,
};
const ready = (changes: Partial<TripFacts> = {}, more: Partial<Departure> = {}) =>
  departure({ ...READY, ...changes }, more);

const people = (state: Departure["passportsRunningOut"][number]["state"], count: number) =>
  Array.from({ length: count }, (_, index) => ({
    fullName: `${state} ${index}`,
    // SAFETY: Made-up ids; nothing here reads a database.
    id: `${state}${index}` as Departure["passportsRunningOut"][number]["id"],
    state,
  }));
const shown = (trip: Departure, reader = HEAD) => {
  const { later, today } = tripToDo(trip, reader, TODAY);
  const say = ({ button, title, why }: (typeof today)[number]) => [title, why, button];
  return { later: later.map(say), today: today.map(say) };
};

/** The trip the owner looked at: 608 people, and leaving in two weeks. */
const BIG = departure(
  {
    active: 608,
    confirmedPax: 608,
    everAdded: 608,
    hasTourManager: true,
    passportsAdded: 600,
    passportsWithoutPicture: 600,
    startDate: "2027-01-18",
    withRoom: 608,
  },
  {
    daysToGo: 14,
    passportsRunningOut: [...people("looksWrong", 7), ...people("endingSoon", 9)],
    passportsRunningOutTotal: 16,
  }
);

describe("What to do today, in order", () => {
  test("the big trip starts with the wrong dates, and its pictures can wait", () => {
    expect(shown(BIG, TYPED)).toEqual({
      later: [
        [
          "600 people have no passport picture",
          "Their details are typed in already. Add pictures when they arrive.",
          "Add pictures",
        ],
      ],
      today: [
        [
          "7 passport dates look wrong",
          "These passports end before the day of issue, or ended more than twenty years ago. Look at the passport and correct it.",
          "Check the 7 dates",
        ],
        [
          "9 passports are ending soon",
          "They end less than six months after the trip. Ask the visa desk if they can travel.",
          "See the 9 people",
        ],
        ["8 people have no passport details", "Ask them for their passport.", "See the 8 people"],
      ],
    });
    const toDo = tripToDo(BIG, TYPED, TODAY);
    expect(tripLine(toDo)).toEqual({ leaves: "Leaves in 14 days", state: "24 to sort out today" });
    expect(toDo.today.map(({ thing }) => thing)).toEqual([
      "expiry.trip1.wrong",
      "expiry.trip1.ending",
      "passports.trip1",
    ]);
  });

  test("with automatic reading on, a picture that is late is for today", () => {
    expect(shown(BIG).today.at(-1)?.[0]).toBe("600 people have no passport picture");
    expect(shown(BIG).later).toEqual([]);
  });

  test("what the trip's line starts with is the first thing to do, in every view", () => {
    expect(tripHead(BIG, TYPED, TODAY)).toMatchObject({
      late: true,
      more: 2,
      text: "7 passport dates look wrong",
    });
  });

  test("one person is named and opens at once", () => {
    const trip = ready({}, { passportsRunningOut: people("ended", 1) });
    expect(shown(trip).today).toEqual([
      [
        "ended 0's passport has ended",
        "Nobody can travel on it any more. Ask for the new passport.",
        "See the person",
      ],
    ]);
    expect(tripToDo(trip, HEAD, TODAY).today[0]?.thing).toBe("person.trip1.ended0");
  });

  test("ended and ending passports are one line that says both", () => {
    const both = [...people("ended", 2), ...people("endingSoon", 1)];
    expect(shown(ready({}, { passportsRunningOut: both })).today[0]?.slice(0, 2)).toEqual([
      "3 passports have ended or are ending soon",
      "Ask for a new passport where it has ended. For the others, ask the visa desk if they can travel.",
    ]);
  });

  test.each([
    [
      "before the trip is over",
      people("endsBeforeTripOver", 2),
      "2 passports are ending soon",
      "They end before the trip is over. Ask for the new passports.",
    ],
    [
      "before the trip is over, one person",
      people("endsBeforeTripOver", 1),
      "endsBeforeTripOver 0's passport is ending soon",
      "It ends before the trip is over. Ask for the new passport.",
    ],
    [
      "before the trip is over, and after it",
      [...people("endsBeforeTripOver", 2), ...people("endingSoon", 3)],
      "5 passports are ending soon",
      "Ask for a new passport where it ends before the trip is over. For the others, ask the visa desk if they can travel.",
    ],
    [
      "already, and before the trip is over",
      [...people("ended", 1), ...people("endsBeforeTripOver", 1)],
      "2 passports have ended or are ending soon",
      "Ask for the new passports. Each has ended or ends before the trip is over.",
    ],
    [
      "in all three ways",
      [...people("ended", 1), ...people("endsBeforeTripOver", 1), ...people("endingSoon", 1)],
      "3 passports have ended or are ending soon",
      "Ask for a new passport where it has ended or ends before the trip is over. For the others, ask the visa desk if they can travel.",
    ],
  ])("passports that end %s", (_when, passportsRunningOut, title, why) => {
    const [line] = tripToDo(ready({}, { passportsRunningOut }), HEAD, TODAY).today;
    expect([line?.title, line?.why]).toEqual([title, why]);
  });

  test("more people than are named are all counted", () => {
    const trip = ready(
      {},
      {
        passportsRunningOut: [...people("looksWrong", 2), ...people("endingSoon", 48)],
        passportsRunningOutTotal: 90,
      }
    );
    expect(shown(trip).today.map(([title]) => title)).toEqual([
      "2 passport dates look wrong",
      "88 passports are ending soon",
    ]);
  });
});

/** Every case, once for each way it can stand: what is to do, and what the button opens. */
const CASES: readonly (readonly [
  string,
  Departure,
  "later" | "today",
  readonly [string, string, string],
  TripReader?,
])[] = [
  [
    "datesMissing",
    ready({ startDate: null }),
    "today",
    [
      "The travel dates are missing",
      "Nothing else can be planned without them. Add them.",
      "Add the dates",
    ],
  ],
  [
    "datesMissing",
    ready({ startDate: null }, { canSetDates: false, operationsOwnerName: "Priya Shah" }),
    "later",
    [
      "The travel dates are missing",
      "Priya Shah adds them. You do not have to do anything.",
      "See the dates",
    ],
  ],
  [
    "newDatesMissing",
    ready({ startDate: null }, { isPostponed: true }),
    "today",
    [
      "The new travel dates are missing",
      "Nothing else can be planned without them. Add them.",
      "Add the dates",
    ],
  ],
  [
    "sheetStopped",
    ready({ sheets: [{ isIn: 38, state: "stopped", total: 90 }] }),
    "today",
    [
      "The sheet stopped at 38 of 90",
      "The others are not on the trip yet. Choose the same sheet again and it goes on.",
      "Choose the sheet again",
    ],
  ],
  [
    "sheetComing",
    ready({ sheets: [{ isIn: 38, state: "under_way", total: 90 }] }),
    "later",
    [
      "A sheet is coming in, 38 of 90 so far",
      "This goes on automatically. You do not have to do anything.",
      "See the sheet",
    ],
  ],
  [
    "passportDatesWrong",
    ready({}, { passportsRunningOut: people("looksWrong", 1) }),
    "today",
    [
      "looksWrong 0's passport dates look wrong",
      "The passport ends before the day of issue, or ended more than twenty years ago. Look at the passport and correct it.",
      "Check the dates",
    ],
  ],
  [
    "passportsEnding",
    ready({}, { passportsRunningOut: people("ended", 2) }),
    "today",
    [
      "2 passports have ended",
      "Nobody can travel on them any more. Ask for the new passports.",
      "See the 2 people",
    ],
  ],
  [
    "passportsDoubtful",
    ready({ passportFilesDoubtful: 3 }),
    "today",
    [
      "3 passports could not be placed",
      "The reading was not sure about them. Look and say whose they are.",
      "Look at the 3",
    ],
  ],
  [
    "filesFailed",
    ready({ passportFilesFailed: 2 }),
    "today",
    [
      "2 passport files could not be read",
      "Open each one and try again, or take it off.",
      "See the 2 files",
    ],
  ],
  [
    "passportsReading",
    ready({ passportFilesBeingRead: 5, passportsAdded: 30 }),
    "later",
    [
      "Reading 30 of 38 passports",
      "This goes on automatically. You do not have to do anything.",
      "See how far it is",
    ],
  ],
  [
    "noDetails",
    ready({ passportsAdded: 37 }, { withoutPassport: ["ASHA RAO"] }),
    "today",
    ["Asha Rao has no passport details", "Ask this person for their passport.", "See the person"],
  ],
  [
    "nobodyYet",
    departure({}),
    "today",
    [
      "Waiting for its passports",
      "Drop them all at once. The people are added when their passports are read.",
      "Add passports",
    ],
  ],
  [
    "nobodyYet",
    departure({}),
    "later",
    [
      "Nobody is on this trip yet",
      "Bring in a sheet with the people, or add them by hand on the trip.",
      "Bring in a sheet",
    ],
    TYPED,
  ],
  [
    "nobodyYet",
    departure({ startDate: "2027-01-20" }, { daysToGo: 16 }),
    "today",
    [
      "Nobody is on this trip yet",
      "Bring in a sheet with the people, or add them by hand on the trip.",
      "Bring in a sheet",
    ],
    TYPED,
  ],
  [
    "driveMissing",
    departure({}),
    "later",
    [
      "Waiting for Google Drive",
      "Passports can be added once an Admin connects it in Settings.",
      "See the passports",
    ],
    { ...HEAD, canTakePassports: false },
  ],
  [
    "passportsToCome",
    ready({ confirmedPax: 40, startDate: "2027-01-20" }, { daysToGo: 16 }),
    "today",
    [
      "2 passports still to come",
      "The Job Card says more people than are on the trip. Ask for the passports of the others.",
      "See the passports",
    ],
  ],
  [
    "noPicture",
    ready({ passportsCompared: 37, passportsWithoutPicture: 1 }),
    "later",
    [
      "1 person has no passport picture",
      "Their details are typed in already. Add pictures when they arrive.",
      "Add the picture",
    ],
  ],
  [
    "toCorrect",
    ready({ passportsCompared: 36, passportsToCorrect: 2 }),
    "today",
    [
      "2 passports to correct",
      "Somebody found a mistake in them. Put it right.",
      "See the 2 passports",
    ],
  ],
  [
    "toCompare",
    ready({ passportsCompared: 0 }),
    "later",
    ["38 passports to compare", "Compare each one with its picture.", "Start comparing"],
  ],
  [
    "toCompare",
    ready({ passportsCompared: 0, startDate: "2027-01-20" }, { daysToGo: 16 }),
    "today",
    ["38 passports to compare", "Compare each one with its picture.", "Start comparing"],
  ],
  [
    "childrenToSettle",
    ready({}, { childrenToSettle: 2 }),
    "later",
    [
      "2 children need a guardian and consent",
      "Choose who looks after them on the trip, and note that a parent agreed.",
      "See the 2 children",
    ],
  ],
  [
    "childrenToSettle",
    ready({ startDate: "2027-01-20" }, { childrenToSettle: 1, daysToGo: 16 }),
    "today",
    [
      "1 child needs a guardian and consent",
      "Choose who looks after them on the trip, and note that a parent agreed.",
      "See the child",
    ],
  ],
  [
    "visasRefused",
    ready({ visasDone: 37, visasRefused: 1 }),
    "today",
    ["1 visa was refused", "Ask the visa desk what can still be done.", "See the visas"],
  ],
  [
    "visasNotBack",
    ready({ visasAsked: 38, visasDone: 0 }),
    "later",
    [
      "38 visas not back yet",
      "They are applied for. You do not have to do anything.",
      "See the visas",
    ],
  ],
  [
    "visasNotBack",
    ready({ startDate: "2027-01-10", visasAsked: 38, visasDone: 0 }, { daysToGo: 6 }),
    "today",
    ["38 visas not back yet", "They should be here by now. Ask where they are.", "See the visas"],
  ],
  [
    "visasToAsk",
    ready({ visasDone: 0 }),
    "today",
    ["38 visas to apply for", "Apply for them, then mark them as applied.", "See the visas"],
  ],
  [
    "noTicket",
    ready(
      { mayIssueTickets: true, needsTickets: true, startDate: "2027-01-10", withoutTicket: 3 },
      { daysToGo: 6 }
    ),
    "today",
    ["3 people have no ticket yet", "Book and add their tickets.", "See the 3 people"],
  ],
  [
    "noTicket",
    ready({ needsTickets: true, startDate: "2027-01-10", withoutTicket: 3 }, { daysToGo: 6 }),
    "later",
    [
      "3 people have no ticket yet",
      "Ticketing books them. You do not have to do anything.",
      "See the 3 people",
    ],
  ],
  [
    "roomsToFill",
    ready({ mayFillRooms: true, withRoom: 0 }),
    "today",
    [
      "The rooms can be filled now",
      "Everybody gets a bed with one press, and you can change it after.",
      "Fill the rooms",
    ],
  ],
  [
    "noHotel",
    ready({ hasHotel: false, withRoom: 0 }),
    "today",
    ["No hotel yet", "People get their rooms once the hotel is there. Add it.", "Add the hotel"],
  ],
  [
    "noRoom",
    ready({ withRoom: 35 }),
    "today",
    ["3 people have no room", "Put them in a room.", "Give them rooms"],
  ],
  [
    "sharedRoom",
    ready({ roomToLookAt: 2 }),
    "today",
    [
      "2 people share a room with somebody else",
      "Nothing says that they belong together. Check that it is right.",
      "Look at the rooms",
    ],
  ],
  [
    "noTourManager",
    ready({ hasTourManager: false }),
    "later",
    ["No tour manager yet", "Choose who leads this trip.", "Choose a tour manager"],
  ],
  [
    "noTourManager",
    ready({ hasTourManager: false, startDate: "2027-01-12" }, { daysToGo: 8 }),
    "today",
    ["No tour manager yet", "Choose who leads this trip.", "Choose a tour manager"],
  ],
  [
    "noTourManager",
    ready({ hasTourManager: false, startDate: "2027-01-12" }, { daysToGo: 8 }),
    "later",
    [
      "No tour manager yet",
      "The Operations Head chooses one. You do not have to do anything.",
      "See the tour manager",
    ],
    { ...HEAD, canChooseTourManager: false },
  ],
  [
    "jobCardNumber",
    ready({}, { trip: { confirmedPax: 100, travellers: 608 } }),
    "later",
    [
      "608 people, but the Job Card says 100",
      "If all of them travel, change the number on the Job Card.",
      "See the trip details",
    ],
  ],
];

describe("Every kind of need has its place and its sentence", () => {
  test.each(CASES)("%s", (name, trip, place, sentence, reader = HEAD) => {
    const toDo = tripToDo(trip, reader, TODAY);
    const line = toDo[place].find(({ key }) => key === name);
    expect([line?.title, line?.why, line?.button]).toEqual([...sentence]);
    const other = place === "today" ? toDo.later : toDo.today;
    expect(other.some(({ key }) => key === name)).toBe(false);
  });

  test("no case is left out of the sentences above", () => {
    expect(new Set(CASES.map(([name]) => name))).toEqual(new Set<string>(TRIP_CASES));
  });

  test("the order is dates, sheet, passports, comparing, children, visas, tickets, rooms, tour manager", () => {
    const late = departure(
      {
        active: 38,
        everAdded: 38,
        mayIssueTickets: true,
        needsTickets: true,
        passportFilesDoubtful: 1,
        passportFilesFailed: 1,
        passportsAdded: 30,
        passportsWithoutPicture: 5,
        sheets: [{ isIn: 38, state: "stopped", total: 90 }],
        startDate: "2027-01-10",
        visasNeeded: 38,
        visasRefused: 2,
        withoutTicket: 38,
        withRoom: 30,
      },
      {
        childrenToSettle: 1,
        daysToGo: 6,
        passportsRunningOut: [...people("looksWrong", 2), ...people("endingSoon", 2)],
      }
    );
    expect(tripToDo(late, TYPED, TODAY).today.map(({ key }) => key)).toEqual([
      "sheetStopped",
      "passportDatesWrong",
      "passportsEnding",
      "passportsDoubtful",
      "filesFailed",
      "noDetails",
      "toCompare",
      "childrenToSettle",
      "visasRefused",
      "noTicket",
      "noRoom",
      "noTourManager",
    ]);
    expect(tripToDo(late, TYPED, TODAY).later.map(({ key }) => key)).toEqual(["noPicture"]);
  });
});

describe("The trips on the left", () => {
  const SOON = { ...BIG, clientName: "Dubai group" };
  const named = (clientName: string, startDate: string | null, facts: Partial<TripFacts> = {}) =>
    ready({ startDate, ...facts }, { clientName, daysToGo: startDate ? 30 : null });
  const names = (trips: readonly Departure[], reader = TYPED) =>
    toDoList(trips, reader, TODAY).map(({ trip }) => trip.clientName);

  test("who needs somebody is on top, the first to leave first, and the others follow", () => {
    const trips = [
      named("Later", "2027-03-20", { withRoom: 30 }),
      named("Fine", "2027-01-10"),
      named("No dates", null),
      SOON,
      named("Next", "2027-02-20", { withRoom: 30 }),
    ];
    expect(names(trips)).toEqual(["Dubai group", "Next", "Later", "No dates", "Fine"]);
    const list = toDoList(trips, TYPED, TODAY);
    expect(list.map((one) => tripLine(one).state)).toEqual([
      "24 to sort out today",
      "8 to sort out by 10 Feb",
      "8 to sort out by 10 Mar",
      "1 to sort out",
      "nothing to do",
    ]);
  });

  test("the heading, the number beside To do and what is late count the same trips", () => {
    // SAFETY: A made-up id; nothing here reads a database.
    const jobCardId = "trip2" as Departure["jobCardId"];
    const list = toDoList(
      [SOON, { ...named("Next", "2027-02-20", { withRoom: 30 }), jobCardId }],
      TYPED,
      TODAY
    );
    expect(headline(list, TYPED)).toBe("2 trips need you");
    expect(headline(list, TYPED, true)).toBe("2 trips need you, 1 late");
    expect(tripsWaiting(list)).toBe(2);
  });

  test("passports that are ending are as late as they say", () => {
    const trip = ready(
      { startDate: "2027-01-18" },
      { daysToGo: 14, passportsRunningOut: people("endingSoon", 2) }
    );
    expect(headline(toDoList([trip], HEAD, TODAY), HEAD, true)).toBe("1 trip needs you, 1 late");
  });

  test("groups of one trip each have a line, and what is about the whole trip is said once", () => {
    const whole = { trip: { confirmedPax: 100, travellers: 608 } };
    const list = toDoList([ready({}, whole), ready({}, whole)], HEAD, TODAY);
    expect(list.flatMap(({ later }) => later.map(({ key }) => key))).toEqual(["jobCardNumber"]);
    const two = [BIG, BIG].map((trip) => tripToDo(trip, TYPED, TODAY));
    expect(headline(two, TYPED)).toBe("1 trip in 2 groups needs you");
  });

  test("a trip that is still being counted says so", () => {
    const [counting] = toDoList([departure({}, { counting: true, steps: [] })], HEAD, TODAY);
    expect(counting && tripLine(counting).state).toBe("still counting the people");
  });

  test("somebody who may only look has no list", () => {
    expect(names([SOON], { ...TYPED, canEdit: false })).toEqual([]);
  });
});

test("the list of a new trip opens the sheets while details are typed", () => {
  const trip = departure({});
  expect(tripToDo(trip, TYPED, TODAY).later[0]?.thing).toBe(tripThing("sheets", trip));
});

describe("The day To do names is the day Trips names", () => {
  const leaving = (startDate: string, facts: Partial<TripFacts> = {}, more = {}) =>
    ready({ startDate, ...facts }, { daysToGo: 30, ...more });
  const TRIPS = ["2027-01-10", "2027-01-18", "2027-02-04", "2027-02-20", "2027-03-20"].flatMap(
    (startDate) => [
      leaving(startDate, { withRoom: 30 }),
      leaving(startDate, { passportsAdded: 30, withRoom: 30 }),
      leaving(startDate, { withRoom: 30 }, { childrenToSettle: 2 }),
      leaving(startDate, {}, { passportsRunningOut: people("endingSoon", 2) }),
      leaving(startDate, { visasDone: 20, withRoom: 30 }),
    ]
  );

  test("one day for all is named, and with different days each step has its own", () => {
    const words = new Set<string>();
    for (const trip of TRIPS) {
      const toDo = tripToDo(trip, HEAD, TODAY);
      const acts = listedNeeds(trip, HEAD, TODAY).filter(({ mark }) => mark === "act");
      const days = acts.map((need) => dueWords(need, TODAY));
      const said = `${tripLine(toDo).state} | ${stepsHeading(toDo)}`;
      const allNow = acts.every(({ due }) => due !== null && due <= TODAY);
      if (acts.length > 0) {
        expect(said.includes("these today")).toBe(allNow);
        expect(tripLine(toDo).state.endsWith("to sort out today")).toBe(allNow);
      }
      if (!allNow && new Set(days).size === 1) {
        expect(said).toContain(`to sort out ${days[0]}`);
        expect(said).toContain(`Do these ${days[0]}`);
      }
      const shownDays = toDo.today.map(({ day }) => day.toLowerCase());
      expect(shownDays).toEqual(
        toDo.due === "mixed" ? days.map((day) => day.toLowerCase()) : days.map(() => "")
      );
      words.add(toDo.due === "today" || toDo.due === "mixed" ? toDo.due : "by");
    }
    expect([...words].sort()).toEqual(["by", "mixed", "today"]);
  });
});
