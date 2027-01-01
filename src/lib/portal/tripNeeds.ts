import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

/**
 * What a trip still needs, in words. To do, Trips, Calendar and the trip page all read this and work
 * nothing out themselves, so they always say the same. The facts come from `crm/tripSteps`.
 */

/** One departing group: a trip, or one travel batch of a trip in series. */
export type Departure = FunctionReturnType<typeof api.crm.tripSteps.listTrips>["trips"][number];
type ServerStep = Departure["steps"][number];
type NeedCode = ServerStep["needs"][number]["code"] | ServerStep["underWay"][number]["code"];

/** What the person looking may do, and what the pages show them. The server decides by itself. */
export interface TripReader {
  canChooseTourManager: boolean;
  canEdit: boolean;
  /** Google Drive is connected and the automatic passports are on. */
  canTakePassports: boolean;
  /** Automatic reading is switched off by choice, so details are typed and a picture can wait. */
  readingOff?: boolean;
  /** Whether a passport came in and when it runs out, which Ticketing books against. */
  readsExpiry: boolean;
  readsPassports: boolean;
  /** Hotels, which only some may open. */
  seesHotels: boolean;
  /** Who leads other trips. A tour manager from outside sees their own trips only. */
  seesManagers: boolean;
  /** Who pays for a guest. Only whoever may change it is shown it. */
  seesPayment: boolean;
  /** Who sleeps where, and what a guest asked for: free words, which can be about their health. */
  seesRooming: boolean;
  seesVisas: boolean;
}

/** act: needs a person. todo: when there is time. move: under way. other: with somebody else. */
export type TripMark = "act" | "done" | "move" | "other" | "quiet" | "todo" | "wait";

export type NeedKind =
  | "children"
  | "compare"
  | "dates"
  | "expiry"
  | "passports"
  | "people"
  | "rooms"
  | "tickets"
  | "tourManager"
  | "visas";

/**
 * Every case that can wait for somebody, in the order a person does them: dates, the sheet, passports,
 * comparing, children, visas, tickets, rooms, the tour manager and the number on the Job Card. Every
 * view takes its first thing from this order; `tripToDo` has the sentence for each.
 */
export const TRIP_CASES = [
  "datesMissing",
  "newDatesMissing",
  "sheetStopped",
  "sheetComing",
  "passportDatesWrong",
  "passportsEnding",
  "passportsDoubtful",
  "filesFailed",
  "passportsReading",
  "noDetails",
  "nobodyYet",
  "driveMissing",
  "passportsToCome",
  "noPicture",
  "toCorrect",
  "toCompare",
  "childrenToSettle",
  "visasRefused",
  "visasNotBack",
  "visasToAsk",
  "noTicket",
  "roomsToFill",
  "noHotel",
  "noRoom",
  "sharedRoom",
  "noTourManager",
  "jobCardNumber",
] as const;
export type TripCase = (typeof TRIP_CASES)[number];

export interface TripNeed {
  /** What it is, or null for what is done or comes later. */
  case: TripCase | null;
  /** How many people or things it is about. */
  count: number;
  /** YYYY-MM-DD, or null for a trip without dates. */
  due: string | null;
  kind: NeedKind;
  label: string;
  late: boolean;
  mark: TripMark;
  text: string;
  /** What opens in the side panel. See `tripThing`. */
  thing: string;
}

type PassportAnswers = Partial<Pick<Departure, "canAddPassports" | "canReadPassports">>;
/**
 * Whether this person adds passports to this trip, and whether they see them. The server says so for
 * each trip: somebody from Operations who only leads it may do neither. An older server says nothing,
 * and then their roles decide.
 */
export const mayAddPassports = (trip: PassportAnswers, reader: TripReader) =>
  reader.canEdit && (trip.canAddPassports ?? true);
export const mayReadPassports = (trip: PassportAnswers, reader: TripReader) =>
  reader.readsPassports && (trip.canReadPassports ?? true);
/** Who adds them, for somebody who may not. */
export const whoAddsPassports = ({
  operationsOwnerName,
}: Pick<Departure, "operationsOwnerName">) =>
  operationsOwnerName
    ? `${operationsOwnerName} adds the passports of this trip.`
    : "The Operations person of this trip adds its passports.";

const DAY_MS = 86_400_000;
const TOUR_MANAGER_SOON_DAYS = 10;
const CHILDREN_DAYS = 28;
const PASSPORT_DAYS = 30;

/** 2581 reads as "2,581" */
export const countWords = (count: number) => count.toLocaleString("en-IN");
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${countWords(count)} ${count === 1 ? one : many}`;

/** How many people a trip has. While some of those agreed are still to come, both numbers. */
export const peopleWords = (travellers: number, agreed: number) =>
  travellers > 0 && travellers < agreed
    ? `${countWords(travellers)} of ${plural(agreed, "person", "people")}`
    : plural(travellers || agreed, "person", "people");

/** The same for a list. A trip whose people are still being counted says no number at all. */
export const tripPeople = ({ confirmedPax, counting, travellers }: Departure) =>
  counting ? "still counting" : peopleWords(travellers, confirmedPax);

const WORD_START = /(^|[\s.'’-])(\p{L})/gu;
/** "ASHA RAO" from a passport reads as "Asha Rao". A name somebody typed stays as they typed it. */
export const personName = (name: string) =>
  name === name.toUpperCase()
    ? name.toLowerCase().replace(WORD_START, (_, before, letter) => before + letter.toUpperCase())
    : name;

/** The lists show a trip from this long before it leaves. The server answers for 400 days at most. */
export const DAYS_AHEAD = 350;

const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, days: number) =>
  new Date(toMs(day) + days * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((toMs(to) - toMs(from)) / DAY_MS);

function dayWords(day: string, options: Intl.DateTimeFormatOptions) {
  return new Date(toMs(day)).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}
/** "Asha Rao has no room", or "3 people have no room" */
const peopleHave = (count: number, names: readonly string[], what: string) =>
  names.length > 0
    ? `${names.map(personName).join(" and ")} ${names.length === 1 ? "has" : "have"} ${what}`
    : `${plural(count, "person has", "people have")} ${what}`;

/** "13 Jan" */
export const shortDay = (day: string) => dayWords(day, { day: "numeric", month: "short" });
/** "13 January 2027" */
export const fullDay = (day: string) =>
  dayWords(day, { day: "numeric", month: "long", year: "numeric" });
/** "Monday 4 January" */
export const weekDay = (day: string) =>
  dayWords(day, { day: "numeric", month: "long", weekday: "long" }).replace(",", "");

/** "12 to 18 Feb", or "28 Feb to 3 Mar" */
export function dayRange(from: string | null, to: string | null) {
  if (!from) {
    return "No dates yet";
  }
  if (!to || to === from) {
    return shortDay(from);
  }
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8))} to ${shortDay(to)}`
    : `${shortDay(from)} to ${shortDay(to)}`;
}

type TripPlace = Pick<Departure, "jobCardId" | "travelBatchId">;

/** Names one departing group in an address. */
export const tripKey = ({ jobCardId, travelBatchId }: TripPlace) =>
  travelBatchId ? `${jobCardId}~${travelBatchId}` : String(jobCardId);
/** `kind.trip.id`: what an address calls the thing in the side panel. */
export const tripThing = (kind: string, trip: TripPlace, id = "") =>
  [kind, tripKey(trip), id].filter(Boolean).join(".");

/** The two dates of somebody whose passport dates look wrong, as the side panel opens them. */
export const datesThing = (trip: TripPlace, personId: string) =>
  tripThing("expiry", trip, `wrong.${personId}`);

/** The number and the dates of a new passport, for somebody whose passport ends. */
export const newPassportThing = (trip: TripPlace, personId: string) =>
  tripThing("expiry", trip, `new.${personId}`);

const NUMBERED_BATCH = /^B0*(\d+)$/;
/** "Group 1" for the travel batch the CRM calls B01, or the name somebody gave it. */
export const groupLabel = (batchCode: string, batchReference: string) => {
  const [, number] = NUMBERED_BATCH.exec(batchCode) ?? [];
  return number ? `Group ${number}` : batchReference || batchCode;
};
export const groupName = ({ batchCode, batchReference }: Departure) =>
  groupLabel(batchCode, batchReference);
export const tripName = (trip: Departure) =>
  groupName(trip) ? `${trip.clientName}, ${groupName(trip)}` : trip.clientName;

/** "24 trips", or "24 trips in 27 groups": the lines a list of trips shows. `more`: not all fit. */
export function tripCount(trips: readonly TripPlace[], more = false) {
  const jobs = new Set(trips.map(({ jobCardId }) => jobCardId)).size;
  const words = plural(jobs, "trip");
  const groups = trips.length > jobs ? ` in ${trips.length} groups` : "";
  return `${more ? "More than " : ""}${words}${groups}`;
}

const hasLeft = ({ daysToGo }: Departure) => daysToGo !== null && daysToGo <= 0;
export const hasEnded = ({ endDate, startDate }: Departure, today: string) =>
  Boolean(startDate) && (endDate ?? startDate ?? "") < today;

const countOf = (step: ServerStep | undefined, code: NeedCode) =>
  [...(step?.needs ?? []), ...(step?.underWay ?? [])].find((need) => need.code === code)?.count ??
  0;

/** What a question before deleting people adds while passports of their trips wait: those stay. */
export const waitingPassportsStay = (trips: readonly Pick<Departure, "steps">[]) =>
  trips.some(({ steps }) => steps.some((step) => countOf(step, "passports_doubtful") > 0))
    ? " A passport that still waits for somebody to look at it stays under Passports. Take it off there."
    : "";

interface Words {
  case: TripCase | null;
  count: number;
  mark: TripMark;
  text: string;
}
const say = (mark: TripMark, text: string, what: TripCase | null = null, count = 1): Words => ({
  case: what,
  count,
  mark,
  text,
});

interface Facts {
  allIn: boolean;
  beingRead: number;
  late: boolean;
  passports: ServerStep | undefined;
  reader: TripReader;
  step: ServerStep;
  trip: Departure;
}

/** A trip nobody is on yet, by how its people can come in. */
function nobodyWords({ late, reader }: Facts) {
  if (reader.canTakePassports) {
    return say("act", "Waiting for its passports", "nobodyYet");
  }
  return reader.readingOff
    ? say(late ? "act" : "todo", "Nobody is on this trip yet", "nobodyYet")
    : say("other", "Waiting for Google Drive", "driveMissing");
}

function peopleWithoutWords({ late, reader, step, trip }: Facts): Words[] {
  const bare = trip.travellers - step.done;
  const typed = countOf(step, "passport_pictures_to_add");
  const words: Words[] = [];
  if (bare > 0) {
    const others = typed > 0 ? `, ${countWords(typed)} more have no picture` : "";
    words.push(
      say(
        "act",
        `${peopleHave(bare, trip.withoutPassport, "no passport yet")}${others}`,
        "noDetails",
        bare
      )
    );
  }
  if (typed > 0) {
    words.push(
      say(
        late && !reader.readingOff ? "act" : "todo",
        typed === 1
          ? "1 number is typed, its picture is missing"
          : `${countWords(typed)} numbers are typed, their pictures are missing`,
        "noPicture",
        typed
      )
    );
  }
  return words;
}

/** Everything about the passports at once. The step of a trip says the first of these. */
function passportCases(facts: Facts): Words[] {
  const { beingRead, late, step, trip } = facts;
  const doubtful = countOf(step, "passports_doubtful");
  const failed = countOf(step, "passport_files_failed");
  if (beingRead > 0) {
    return [
      say(
        "move",
        `Reading ${step.done + doubtful} of ${Math.max(step.total, beingRead + step.done + doubtful)}`,
        "passportsReading",
        beingRead
      ),
    ];
  }
  const words: Words[] = [];
  if (doubtful > 0) {
    words.push(
      say(
        "act",
        `${plural(doubtful, "passport")} ${doubtful === 1 ? "needs" : "need"} you`,
        "passportsDoubtful",
        doubtful
      )
    );
  }
  if (failed > 0) {
    words.push(say("act", `${plural(failed, "file")} did not get in`, "filesFailed", failed));
  }
  if (trip.travellers > 0) {
    words.push(...peopleWithoutWords(facts));
  }
  if (words.length > 0) {
    return words;
  }
  if (trip.travellers === 0) {
    return [nobodyWords(facts)];
  }
  const toCome = countOf(step, "passports_to_add");
  if (toCome > 0) {
    return [
      say(
        late ? "act" : "wait",
        `${plural(toCome, "passport")} still to come`,
        "passportsToCome",
        toCome
      ),
    ];
  }
  // While a sheet is not wholly in, nobody knows yet that these are all.
  return [
    trip.steps.some((one) => one.step === "people")
      ? say("wait", `${countWords(step.done)} are in so far`)
      : say("done", `All ${countWords(step.done)} are in`),
  ];
}

function sheetWords({ step }: Facts): Words {
  const isIn = `${countWords(step.done)} of ${countWords(step.total)}`;
  return countOf(step, "sheet_stopped") > 0
    ? say("act", `The sheet stopped at ${isIn}`, "sheetStopped")
    : say("move", `A sheet is coming in, ${isIn} so far`, "sheetComing");
}

function ticketWords({ step, trip }: Facts): Words {
  const without = step.total - step.done;
  if (trip.travellers === 0) {
    return say("wait", "After the people are in");
  }
  if (without === 0) {
    return say("done", "Everybody has a ticket");
  }
  const words = `${plural(without, "person has", "people have")} no ticket yet`;
  // The server knows who may issue tickets: for everybody else they are with Ticketing.
  if (countOf(step, "waiting_for_ticketing") > 0) {
    return say("other", `Waiting for Ticketing: ${words}`, "noTicket", without);
  }
  return say(step.state === "needs_person" ? "act" : "wait", words, "noTicket", without);
}

function compareWords({ allIn, beingRead, late, passports, step }: Facts): Words {
  const toCompare = countOf(step, "passports_to_compare");
  const toCorrect = countOf(step, "passports_to_correct");
  if (beingRead > 0 || !passports?.done) {
    return say("wait", "After the passports are read");
  }
  if (toCompare > 0) {
    return say(
      late ? "act" : "todo",
      `${plural(toCompare, "passport")} to compare`,
      "toCompare",
      toCompare
    );
  }
  if (toCorrect > 0) {
    return say("act", `${plural(toCorrect, "passport")} to correct`, "toCorrect", toCorrect);
  }
  if (countOf(passports, "passport_pictures_to_add") > 0) {
    return say("wait", "After their pictures are in");
  }
  return allIn ? say("done", "All compared") : say("wait", "All compared so far");
}

function visaWords({ allIn, late, step, trip }: Facts): Words {
  const refused = countOf(step, "visas_refused");
  const notBack = countOf(step, "visas_not_back");
  const asked = countOf(step, "visas_asked") + notBack;
  const toAsk = countOf(step, "visas_to_ask");
  if (refused > 0) {
    return say(
      "act",
      `${plural(refused, "visa was", "visas were")} refused`,
      "visasRefused",
      refused
    );
  }
  if (toAsk > 0) {
    return allIn || asked + step.done > 0
      ? say("act", `${plural(toAsk, "visa")} to apply for`, "visasToAsk", toAsk)
      : say("wait", "After the passports are in");
  }
  if (asked > 0) {
    return say(
      late || notBack > 0 ? "act" : "move",
      `${plural(asked, "visa")} not back yet`,
      "visasNotBack",
      asked
    );
  }
  if (!allIn) {
    return say("wait", "All granted so far");
  }
  return say("done", trip.visasOnArrival === step.total ? "Visa on arrival" : "All granted");
}

function roomWords({ allIn, reader, step, trip }: Facts): Words {
  const without = countOf(step, "people_without_room");
  if (countOf(step, "rooms_to_fill") > 0) {
    return say("act", "The rooms can be filled now", "roomsToFill");
  }
  if (step.done === 0 && !allIn) {
    return say(
      "wait",
      reader.readsPassports ? "Filled when the passports are in" : "Filled when everybody is in"
    );
  }
  if (countOf(step, "hotel_to_add") > 0) {
    return say("act", "No hotel yet", "noHotel");
  }
  if (without > 0) {
    return say("act", peopleHave(without, trip.withoutRoom, "no room"), "noRoom", without);
  }
  const toLookAt = countOf(step, "people_in_room_to_look_at");
  if (toLookAt > 0) {
    return say(
      "act",
      `${plural(toLookAt, "person shares", "people share")} a room, check that this is right`,
      "sharedRoom",
      toLookAt
    );
  }
  return trip.travellers < step.total || step.done < trip.travellers
    ? say("wait", "More people to come")
    : say("done", "Everybody has a room");
}

function tourManagerWords({ reader, step, trip }: Facts, othersDone: boolean): Words {
  if (step.done > 0) {
    return say("done", trip.tourManagerName || "Chosen");
  }
  const soon = (step.daysLate ?? 0) > -TOUR_MANAGER_SOON_DAYS;
  if (!(soon || othersDone)) {
    return say("wait", "No tour manager yet");
  }
  return reader.canEdit && !reader.canChooseTourManager
    ? say("other", "The Operations Head chooses the tour manager", "noTourManager")
    : say(soon ? "act" : "todo", "No tour manager yet", "noTourManager");
}

const LABELS = {
  children: "Children",
  compare: "Compare",
  dates: "Dates",
  expiry: "Passport",
  passports: "Passports",
  people: "People",
  rooms: "Rooms",
  tickets: "Tickets",
  tourManager: "Tour manager",
  visas: "Visas",
} as const satisfies Record<NeedKind, string>;

const WORDS = {
  compare: compareWords,
  dates: ({ trip }: Facts) => {
    const what = trip.isPostponed ? "newDatesMissing" : "datesMissing";
    if (trip.canSetDates) {
      return say(
        "act",
        trip.isPostponed ? "Add the new dates" : "The travel dates are missing",
        what
      );
    }
    return say(
      "other",
      trip.isPostponed ? "The new dates are missing" : "The travel dates are missing",
      what
    );
  },
  people: sheetWords,
  rooms: roomWords,
  tickets: ticketWords,
  visas: visaWords,
};

const SHEET = "Sheet";
/** What a step is called and what it opens. The step of people is there for a sheet only. */
const placeOf = ({ step }: ServerStep, trip: Departure) =>
  step === "people"
    ? { label: SHEET, thing: tripThing("sheets", trip) }
    : { label: LABELS[step], thing: tripThing(step, trip) };

/** Everybody who was agreed is on the trip, and with a passport where the reader may know that. */
function isAllIn(trip: Departure, reader: TripReader) {
  const passports = trip.steps.find(({ step }) => step === "passports");
  if (!reader.readsPassports) {
    return trip.travellers >= trip.confirmedPax;
  }
  const isWaiting =
    passports?.needs.some(({ code }) => code !== "passport_pictures_to_add") ||
    countOf(passports, "passports_being_read") > 0;
  return (
    Boolean(passports?.done) && !isWaiting && !trip.steps.some(({ step }) => step === "people")
  );
}

const LISTED: ReadonlySet<TripMark> = new Set(["act", "move", "other", "todo"]);
/** Every case of each step, the most urgent first. Only the passports have more than one at a time. */
function stepCases(trip: Departure, reader: TripReader): TripNeed[][] {
  const passports = trip.steps.find(({ step }) => step === "passports");
  const beingRead = countOf(passports, "passports_being_read");
  const allIn = isAllIn(trip, reader);
  const needs: TripNeed[][] = [];
  const shown = reader.seesRooming ? trip.steps : trip.steps.filter(({ step }) => step !== "rooms");
  for (const step of shown) {
    const isPast = (step.daysLate ?? 0) > 0;
    const facts = { allIn, beingRead, late: isPast, passports, reader, step, trip };
    let cases: Words[];
    if (step.step === "passports") {
      cases = passportCases(facts);
    } else if (step.step === "tourManager") {
      const othersDone =
        allIn && needs.every(([need]) => ["done", "move", "other"].includes(need?.mark ?? "done"));
      cases = [tourManagerWords(facts, othersDone)];
    } else {
      cases = [WORDS[step.step](facts)];
    }
    needs.push(
      (hasLeft(trip) ? cases.slice(0, 1) : cases).map((words) => {
        const mark = hasLeft(trip) ? "done" : words.mark;
        // While details are typed by choice, no day is set for a picture.
        const due = words.case === "noPicture" && reader.readingOff ? null : step.dueDate;
        return {
          ...words,
          due,
          kind: step.step,
          // What says "2 days late" is late wherever that is counted or coloured. See `dueWords`.
          late: isPast && due !== null && LISTED.has(mark),
          mark,
          ...placeOf(step, trip),
        };
      })
    );
    if (
      step.step === "compare" &&
      reader.seesVisas &&
      !trip.steps.some((one) => one.step === "visas")
    ) {
      needs.push([
        {
          case: null,
          count: 0,
          due: null,
          kind: "visas",
          label: LABELS.visas,
          late: false,
          mark: trip.travellers === 0 && !hasLeft(trip) ? "wait" : "done",
          text: trip.travellers === 0 ? "After the passports are in" : "No visa needed",
          thing: tripThing("visas", trip),
        },
      ]);
    }
  }
  return needs;
}

/** The steps of one departing group, in their order. Once it has left there is nothing to get ready. */
export const tripSteps = (trip: Departure, reader: TripReader): TripNeed[] =>
  stepCases(trip, reader).flatMap((cases) => cases.slice(0, 1));

/** "608 people, but the Job Card says 100": of the whole trip, so it stands beside one of its groups. */
function mismatch({ startDate, trip: whole, ...trip }: Departure): TripNeed[] {
  return whole && startDate && whole.travellers > whole.confirmedPax
    ? [
        {
          case: "jobCardNumber",
          count: 1,
          due: null,
          kind: "people",
          label: LABELS.people,
          late: false,
          mark: "todo",
          text: `${plural(whole.travellers, "person", "people")}, but the Job Card says ${countWords(whole.confirmedPax)}`,
          thing: `details.${trip.jobCardId}`,
        },
      ]
    : [];
}

/** People whose passport dates look wrong, and those whose passport has ended or is ending soon. */
export function passportDatePeople(trip: Departure) {
  const wrong = trip.passportsRunningOut.filter(({ state }) => state === "looksWrong");
  const ending = trip.passportsRunningOut.filter(({ state }) => state !== "looksWrong");
  return {
    ending,
    endingCount: Math.max(ending.length, (trip.passportsRunningOutTotal ?? 0) - wrong.length),
    wrong,
  };
}

/** "9 passports are ending soon", "2 passports have ended", or both in one sentence. */
export function endingWords(people: Departure["passportsRunningOut"], count: number) {
  const ended = people.filter(({ state }) => state === "ended").length;
  const [only] = people;
  if (only && count === 1) {
    return `${personName(only.fullName)}'s passport ${ended > 0 ? "has ended" : "is ending soon"}`;
  }
  if (ended === count) {
    return `${plural(count, "passport")} have ended`;
  }
  return `${plural(count, "passport")} ${ended > 0 ? "have ended or " : ""}are ending soon`;
}

type PassportDay = Departure["passportsRunningOut"][number]["state"];
/** What stands behind a name in the list of passports that end. */
export const passportEndWord = (state: PassportDay) => {
  if (state === "ended") {
    return "Has ended";
  }
  return state === "endsBeforeTripOver" ? "Ends before the trip is over" : "Ending soon";
};
/** What to do about passports that end: a new one, or the visa desk where it outlasts the trip. */
export function endingWhy(people: Departure["passportsRunningOut"], count: number) {
  const has = (state: PassportDay) => people.some((person) => person.state === state);
  const reasons = [
    has("ended") && "has ended",
    has("endsBeforeTripOver") && "ends before the trip is over",
  ].filter(Boolean);
  const isOne = count === 1;
  const ask = isOne ? "Ask for the new passport." : "Ask for the new passports.";
  if (reasons.length === 0) {
    return `${isOne ? "It ends" : "They end"} less than six months after the trip. Ask the visa desk if they can travel.`;
  }
  // Who is not named ends later than everybody who is.
  if (has("endingSoon") || count > people.length) {
    return `Ask for a new passport where it ${reasons.join(" or ")}. For the others, ask the visa desk if they can travel.`;
  }
  if (reasons.length > 1) {
    return `${ask} Each ${reasons.join(" or ")}.`;
  }
  return has("ended")
    ? `Nobody can travel on ${isOne ? "it" : "them"} any more. ${ask}`
    : `${isOne ? "It ends" : "They end"} before the trip is over. ${ask}`;
}

function passportDateNeeds(trip: Departure, startDate: string, today: string): TripNeed[] {
  const { ending, endingCount, wrong } = passportDatePeople(trip);
  const due = addDays(startDate, -PASSPORT_DAYS);
  const needOf = (
    what: "passportDatesWrong" | "passportsEnding",
    which: "ending" | "wrong",
    people: Departure["passportsRunningOut"],
    count: number,
    text: string
  ): TripNeed[] => {
    const [first] = people;
    const thingOfOne = (id: string) =>
      which === "wrong" ? datesThing(trip, id) : tripThing("person", trip, id);
    return first
      ? [
          {
            case: what,
            count,
            due,
            kind: "expiry",
            label: LABELS.expiry,
            late: due < today,
            mark: "act",
            text,
            thing: count === 1 ? thingOfOne(first.id) : tripThing("expiry", trip, which),
          },
        ]
      : [];
  };
  const [only] = wrong;
  const wrongText =
    only && wrong.length === 1
      ? `${personName(only.fullName)}'s passport dates look wrong`
      : `${plural(wrong.length, "passport date")} look wrong`;
  return [
    ...needOf("passportDatesWrong", "wrong", wrong, wrong.length, wrongText),
    ...needOf("passportsEnding", "ending", ending, endingCount, endingWords(ending, endingCount)),
  ];
}

/** Small things beside the steps. */
export function tripExtras(trip: Departure, reader: TripReader, today: string): TripNeed[] {
  const { childrenToSettle: children, startDate } = trip;
  const reading = trip.steps.some((step) => countOf(step, "passports_being_read") > 0);
  if (!(reader.readsPassports && startDate) || hasLeft(trip) || reading) {
    return [];
  }
  const extras: TripNeed[] = [];
  const childrenDue = addDays(startDate, -CHILDREN_DAYS);
  if (children > 0) {
    extras.push({
      case: "childrenToSettle",
      count: children,
      due: childrenDue,
      kind: "children",
      label: LABELS.children,
      late: childrenDue < today,
      mark: childrenDue < today ? "act" : "todo",
      text: `${plural(children, "child needs", "children need")} a guardian and consent`,
      thing: tripThing("children", trip),
    });
  }
  return [...extras, ...passportDateNeeds(trip, startDate, today), ...mismatch(trip)];
}

const RANK = {
  act: 0,
  done: 6,
  move: 2,
  other: 3,
  quiet: 5,
  todo: 1,
  wait: 4,
} satisfies Record<TripMark, number>;
const placeInOrder = (need: TripNeed) =>
  need.case ? TRIP_CASES.indexOf(need.case) : TRIP_CASES.length;
/** What needs a person first, and each kind in the order of `TRIP_CASES`. */
export const inOrder = (needs: readonly TripNeed[]) =>
  [...needs].sort(
    (left, right) => RANK[left.mark] - RANK[right.mark] || placeInOrder(left) - placeInOrder(right)
  );

/** All that waits for somebody on one trip, in order. Somebody who may only look has no list. */
export const listedNeeds = (trip: Departure, reader: TripReader, today: string): TripNeed[] =>
  reader.canEdit && !hasLeft(trip)
    ? inOrder(
        [...stepCases(trip, reader).flat(), ...tripExtras(trip, reader, today)].filter(({ mark }) =>
          LISTED.has(mark)
        )
      )
    : [];

export interface TripHead extends Pick<TripNeed, "due" | "label" | "late" | "mark" | "text"> {
  /** How many more things of this trip need a person. */
  more: number;
  /** Blank when there is nothing to open. */
  thing: string;
}

/** The one sentence a list shows for a trip. */
export function tripHead(trip: Departure, reader: TripReader, today: string): TripHead {
  const plain = { due: null, label: "", late: false, more: 0, thing: "" };
  if (hasLeft(trip)) {
    const back = trip.endDate ?? trip.startDate ?? "";
    return {
      ...plain,
      mark: "quiet",
      text: hasEnded(trip, today)
        ? `Home since ${shortDay(back)}`
        : `Away until ${shortDay(back)} with ${trip.tourManagerName || "no tour manager"}`,
    };
  }
  if (trip.counting) {
    return { ...plain, mark: "move", text: "Still counting the people" };
  }
  if (trip.emptyGroup && trip.steps.length === 0) {
    return { ...plain, mark: "quiet", text: "Nobody is in this group yet" };
  }
  const needs = inOrder([...stepCases(trip, reader).flat(), ...tripExtras(trip, reader, today)]);
  const inTurn = (mark: TripMark) => needs.find((need) => need.mark === mark);
  const first =
    inTurn("act") ?? inTurn("move") ?? inTurn("todo") ?? inTurn("other") ?? inTurn("wait");
  if (!first) {
    return {
      ...plain,
      mark: "done",
      text: reader.readsPassports ? "Ready to travel" : "Nothing left to do that you can see",
    };
  }
  const acts = needs.filter(({ mark }) => mark === "act").length;
  return {
    ...first,
    more: first.mark === "act" ? acts - 1 : 0,
    thing: first.mark === "wait" ? "" : first.thing,
  };
}

export const isReady = (trip: Departure, reader: TripReader, today: string) =>
  reader.readsPassports && !hasLeft(trip) && tripHead(trip, reader, today).mark === "done";

export function inDays({ daysToGo }: Departure) {
  if (daysToGo === null) {
    return "No dates yet";
  }
  if (daysToGo <= 0) {
    return "Away now";
  }
  return daysToGo === 1 ? "Tomorrow" : `In ${daysToGo} days`;
}

/** "2 days late", "today" or "by 13 Jan"; blank for what is done or comes later. */
export function dueWords({ due, mark }: Pick<TripNeed, "due" | "mark">, today: string) {
  if (!(due && LISTED.has(mark))) {
    return "";
  }
  const left = daysBetween(today, due);
  if (left < 0) {
    return `${plural(-left, "day")} late`;
  }
  return left === 0 ? "today" : `by ${shortDay(due)}`;
}
