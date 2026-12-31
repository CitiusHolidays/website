import { calendarDayMs, isCalendarDate, shiftCalendarDate } from "../referenceTimePolicy";

/**
 * What has to be ready before a group travels, and when. The owner's five steps and their days
 * before departure (31 Dec 2026) live here and nowhere else. Every date is an office date, India
 * Standard Time, written YYYY-MM-DD.
 */
export const DAYS_BEFORE_DEPARTURE = {
  compare: 28,
  passports: 30,
  rooms: 10,
  /** Not one of the five: the day the CRM's reminder about tickets has always counted from. */
  tickets: 14,
  tourManager: 7,
  visas: 14,
} as const;

/** A step due later than this many days from today, with nothing waiting for a person, is "later". */
export const LOOK_AHEAD_DAYS = 14;

export const TRIP_STEPS = [
  "dates",
  /** Only while a sheet with people is not wholly in. */
  "people",
  "passports",
  "compare",
  "visas",
  "tickets",
  "rooms",
  "tourManager",
] as const;
export type TripStepName = (typeof TRIP_STEPS)[number];

export const TRIP_STEP_STATES = ["needs_person", "under_way", "later", "done"] as const;
export type TripStepState = (typeof TRIP_STEP_STATES)[number];

/** What a person has to do. The screen turns each code into words. */
export const TRIP_STEP_NEEDS = [
  "dates_to_add",
  "hotel_to_add",
  "passport_files_failed",
  "passport_pictures_to_add",
  "passports_doubtful",
  "passports_expiring",
  "passports_to_add",
  "passports_to_compare",
  "passports_to_correct",
  "people_in_room_to_look_at",
  "people_without_room",
  "people_without_ticket",
  "rooms_to_fill",
  "sheet_stopped",
  "tour_manager_to_choose",
  "visas_not_back",
  "visas_refused",
  "visas_to_ask",
] as const;
export type TripStepNeed = (typeof TRIP_STEP_NEEDS)[number];

/** What goes on by itself, or waits for somebody outside the office. */
export const TRIP_STEP_UNDER_WAY = [
  "passports_being_read",
  "sheet_coming_in",
  "visas_asked",
  "waiting_for_ticketing",
] as const;
export type TripStepUnderWay = (typeof TRIP_STEP_UNDER_WAY)[number];

export interface Counted<Code extends string> {
  code: Code;
  count: number;
}

export interface TripStep {
  /** Days past the due date: 0 is due today, a negative number is days left. Null without a date. */
  daysLate: number | null;
  done: number;
  dueDate: string | null;
  needs: Counted<TripStepNeed>[];
  state: TripStepState;
  step: TripStepName;
  total: number;
  underWay: Counted<TripStepUnderWay>[];
}

/** One departing group: a trip, or one travel batch of a trip in series. Cancelled people are in none of the counts but `everAdded`. */
export interface TripFacts {
  active: number;
  /** People booked to travel. Those not added yet still need a passport. */
  confirmedPax: number;
  /** Everybody ever added, cancelled people too, so a cancellation does not look like a missing person. */
  everAdded: number;
  hasHotel: boolean;
  hasTourManager: boolean;
  /**
   * Nobody is in this group, and they are elsewhere on the trip: without a group, or the trip has all
   * the people booked. A group whose own people have yet to come is not empty in this sense.
   */
  isEmptyGroup: boolean;
  /** The CRM may fill the rooms of this trip once somebody presses the button (`roomFillStart`). */
  mayFillRooms: boolean;
  /** The reader may issue tickets, so a missing one is their work. For others Ticketing has it. */
  mayIssueTickets: boolean;
  /** False when the client books the flights: the query says that no ticketing is required. */
  needsTickets: boolean;
  passportFilesBeingRead: number;
  passportFilesDoubtful: number;
  /** Files that could not be read at all. A person has to look at them. */
  passportFilesFailed: number;
  passportsAdded: number;
  passportsCompared: number;
  /** Expired, or soon after this trip. */
  passportsExpiring: number;
  passportsToCorrect: number;
  /** The number is there and no picture of it, and nobody compared it by hand. */
  passportsWithoutPicture: number;
  /** In a room staff made of people nothing recorded joins, and nobody confirmed. */
  roomToLookAt: number;
  /** Sheets with people that are not wholly in: how many are in, of how many. */
  sheets: readonly { isIn: number; state: "stopped" | "under_way"; total: number }[];
  startDate: string | null | undefined;
  visasAsked: number;
  visasDone: number;
  visasNeeded: number;
  visasRefused: number;
  withoutTicket: number;
  withRoom: number;
}

const DAY_MS = 86_400_000;

/** Whole days from one office date to another. */
export function daysBetween(from: string, to: string) {
  const [start, end] = [calendarDayMs(from), calendarDayMs(to)];
  return start === null || end === null ? Number.NaN : Math.round((end - start) / DAY_MS);
}

interface Work {
  done: number;
  needs: Counted<TripStepNeed>[];
  total: number;
  underWay?: Counted<TripStepUnderWay>[];
}

/** Needs that are waiting already, however far away the trip is. */
const WAITING_NOW: ReadonlySet<TripStepNeed> = new Set([
  "passport_files_failed",
  "passports_doubtful",
  "passports_expiring",
  "passports_to_compare",
  "passports_to_correct",
  "people_in_room_to_look_at",
  "rooms_to_fill",
  "sheet_stopped",
  "visas_not_back",
  "visas_refused",
]);

const some = <Code extends string>(code: Code, count: number): Counted<Code>[] =>
  count > 0 ? [{ code, count }] : [];

function stateOf(work: Work, daysLate: number): TripStepState {
  if (work.needs.length > 0) {
    const waits =
      daysLate >= -LOOK_AHEAD_DAYS || work.needs.some(({ code }) => WAITING_NOW.has(code));
    if (waits) {
      return "needs_person";
    }
  }
  if ((work.underWay ?? []).length > 0) {
    return "under_way";
  }
  return work.needs.length === 0 && work.total > 0 && work.done >= work.total ? "done" : "later";
}

/** Visas asked for in time wait by themselves. Past the due date somebody has to ask where they are. */
function visaWorkOf(facts: TripFacts, isLate: boolean): Work {
  return {
    done: facts.visasDone,
    needs: [
      ...some(
        "visas_to_ask",
        facts.visasNeeded - facts.visasAsked - facts.visasDone - facts.visasRefused
      ),
      ...some("visas_refused", facts.visasRefused),
      ...some("visas_not_back", isLate ? facts.visasAsked : 0),
    ],
    total: facts.visasNeeded,
    underWay: some("visas_asked", isLate ? 0 : facts.visasAsked),
  };
}

function passportWorkOf(facts: TripFacts): Work {
  const people = peopleExpected(facts);
  const withoutPassport = people - facts.passportsAdded;
  // A file in hand is most likely one of the missing passports, so nobody is asked for it again.
  const filesInHand =
    facts.passportFilesBeingRead + facts.passportFilesDoubtful + facts.passportFilesFailed;
  const filesLeft = Math.max(0, filesInHand - withoutPassport);
  return {
    done: facts.passportsAdded,
    needs: [
      ...some("passports_doubtful", facts.passportFilesDoubtful),
      ...some("passport_files_failed", facts.passportFilesFailed),
      // With nobody booked and nobody added, somebody still has to add the group.
      ...(people === 0 && filesInHand === 0
        ? [{ code: "passports_to_add" as const, count: 0 }]
        : some("passports_to_add", withoutPassport - filesInHand)),
      ...some("passport_pictures_to_add", facts.passportsWithoutPicture - filesLeft),
    ],
    total: people,
    underWay: some("passports_being_read", facts.passportFilesBeingRead),
  };
}

function roomWorkOf(facts: TripFacts): Work {
  const withoutRoom = facts.active - facts.withRoom;
  return {
    done: facts.withRoom,
    needs: [
      ...(facts.hasHotel || (facts.active > 0 && withoutRoom === 0)
        ? []
        : [{ code: "hotel_to_add" as const, count: 1 }]),
      // The same number as the rooms page lists, whatever the reason they have none.
      ...some(facts.mayFillRooms ? "rooms_to_fill" : "people_without_room", withoutRoom),
      ...some("people_in_room_to_look_at", facts.roomToLookAt),
    ],
    total: peopleExpected(facts),
  };
}

/** Everybody on the trip, and those booked who are not added yet. */
const peopleExpected = ({ active, confirmedPax, everAdded }: TripFacts) =>
  active + Math.max(0, confirmedPax - everAdded);

/** The people of sheets that stopped half way, or are still coming in. Null without such a sheet. */
function sheetWorkOf({ sheets }: TripFacts): Work | null {
  if (sheets.length === 0) {
    return null;
  }
  const missing = (state: "stopped" | "under_way") =>
    sheets
      .filter((sheet) => sheet.state === state)
      .reduce((sum, { isIn, total }) => sum + total - isIn, 0);
  return {
    done: sheets.reduce((sum, { isIn }) => sum + isIn, 0),
    needs: some("sheet_stopped", missing("stopped")),
    total: sheets.reduce((sum, { total }) => sum + total, 0),
    underWay: some("sheet_coming_in", missing("under_way")),
  };
}

/** A missing ticket is work for who may issue it. Others read, once it is near, who has it. */
function ticketWorkOf(facts: TripFacts, daysToGo: number): Work | null {
  if (!facts.needsTickets) {
    return null;
  }
  const { mayIssueTickets, withoutTicket } = facts;
  const isNear = daysToGo <= DAYS_BEFORE_DEPARTURE.tickets + LOOK_AHEAD_DAYS;
  return {
    done: facts.active - withoutTicket,
    needs: some("people_without_ticket", mayIssueTickets ? withoutTicket : 0),
    total: facts.active,
    underWay: some("waiting_for_ticketing", !mayIssueTickets && isNear ? withoutTicket : 0),
  };
}

function workOf(facts: TripFacts, daysToGo: number) {
  const areVisasLate = daysToGo < DAYS_BEFORE_DEPARTURE.visas;
  return {
    compare: {
      done: facts.passportsCompared,
      needs: [
        ...some(
          "passports_to_compare",
          facts.passportsAdded -
            facts.passportsCompared -
            facts.passportsToCorrect -
            facts.passportsWithoutPicture
        ),
        ...some("passports_to_correct", facts.passportsToCorrect),
        ...some("passports_expiring", facts.passportsExpiring),
      ],
      total: peopleExpected(facts),
    },
    passports: passportWorkOf(facts),
    rooms: roomWorkOf(facts),
    tickets: ticketWorkOf(facts, daysToGo),
    tourManager: {
      done: facts.hasTourManager ? 1 : 0,
      needs: some("tour_manager_to_choose", facts.hasTourManager ? 0 : 1),
      total: 1,
    },
    visas: facts.visasNeeded > 0 ? visaWorkOf(facts, areVisasLate) : null,
  } satisfies Record<Exclude<TripStepName, "dates" | "people">, Work | null>;
}

/** The step of a sheet has no day of its own: what is missing is missing now. */
function sheetStep(own: Work): TripStep {
  return {
    daysLate: null,
    done: own.done,
    dueDate: null,
    needs: own.needs,
    state: own.needs.length > 0 ? "needs_person" : "under_way",
    step: "people",
    total: own.total,
    underWay: own.underWay ?? [],
  };
}

/**
 * The steps of one departing group on a day. A trip made late has steps that are due already; a
 * trip nobody needs a visa for has no visa step; without a start date the only steps are adding it,
 * and a sheet that is not wholly in. An empty group has none.
 */
export function tripSteps(facts: TripFacts, today: string): TripStep[] {
  const { startDate } = facts;
  const sheet = sheetWorkOf(facts);
  const people = sheet ? [sheetStep(sheet)] : [];
  if (facts.isEmptyGroup) {
    return people;
  }
  if (!(startDate && isCalendarDate(startDate))) {
    return [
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
      ...people,
    ];
  }
  const work = workOf(facts, daysBetween(today, startDate));
  return TRIP_STEPS.flatMap((step): TripStep[] => {
    if (step === "dates" || step === "people") {
      return step === "people" ? people : [];
    }
    const own: Work | null = work[step];
    if (!own) {
      return [];
    }
    const dueDate = shiftCalendarDate(startDate, -DAYS_BEFORE_DEPARTURE[step]);
    const daysLate = daysBetween(dueDate, today);
    return [
      {
        daysLate,
        done: own.done,
        dueDate,
        needs: own.needs,
        state: stateOf(own, daysLate),
        step,
        total: own.total,
        underWay: own.underWay ?? [],
      },
    ];
  });
}

interface Urgency {
  daysLate: number | null;
  jobCode: string;
  startDate: string | null;
  step: TripStepName;
}

/** Without dates nobody knows how urgent it is: after what is due, before what is not due yet. */
const urgencyOf = (daysLate: number | null) => daysLate ?? -0.5;

/** Latest first, then the group that leaves first, then the trip and the order of the steps. */
export function compareUrgency(left: Urgency, right: Urgency) {
  return (
    urgencyOf(right.daysLate) - urgencyOf(left.daysLate) ||
    (left.startDate ?? "").localeCompare(right.startDate ?? "") ||
    left.jobCode.localeCompare(right.jobCode) ||
    TRIP_STEPS.indexOf(left.step) - TRIP_STEPS.indexOf(right.step)
  );
}
