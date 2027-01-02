import { PENDING_VISA_STATUSES } from "@convex/crm/figureLists";
import { useSyncExternalStore } from "react";
import { getPassportExpiryInfo } from "@/lib/portal/passportExpiry";
import { type Departure, fullDay, groupLabel, type TripReader } from "@/lib/portal/tripNeeds";
import { lookUp } from "../lookUp";
import { isGoing, type Person } from "../useTrip";
import {
  callWord,
  FOOD_CHOICES,
  kindOfRoom,
  passportWord,
  recorded,
  visaWord,
} from "./peopleWords";

/** What a table of people shows: a trip's own, or "people" for everybody. */
export interface PeopleView {
  chosen: ReadonlySet<string>;
  filters: Readonly<Record<string, string>>;
  search: string;
  sort: string;
  sortsDown: boolean;
}
const START: PeopleView = {
  chosen: new Set(),
  filters: {},
  search: "",
  sort: "",
  sortsDown: false,
};
const COLUMNS_KEY = "citius:operations:columns";
const FIRST_COLUMNS = ["trip", "group", "passport", "visa", "room", "call"];
const LOOKING_COLUMNS = ["trip", "ticket", "received", "exp", "kind", "call", "food", "hub"];

const views = new Map<string, PeopleView>();
const listeners = new Set<() => void>();
let columns: readonly string[] | null | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function tell() {
  for (const listener of listeners) {
    listener();
  }
}

const viewOf = (key: string) => views.get(key) ?? START;
const onServer = () => START;
/** The table and its panels (Filter, Columns, Change) share this, so a panel shows at once in the table. */
export const usePeopleView = (key: string) =>
  useSyncExternalStore(subscribe, () => viewOf(key), onServer);
export function changePeopleView(key: string, change: Partial<PeopleView>) {
  views.set(key, { ...viewOf(key), ...change });
  tell();
}

function readColumns() {
  if (columns === undefined) {
    columns = null;
    try {
      const saved = window.localStorage.getItem(COLUMNS_KEY);
      columns = saved === null ? null : saved.split(",");
    } catch {
      // A browser that refuses storage shows the usual columns.
    }
  }
  return columns;
}
export const useSavedColumns = () => useSyncExternalStore(subscribe, readColumns, () => null);
export function saveColumns(next: readonly string[] | null) {
  columns = next;
  try {
    if (next) {
      window.localStorage.setItem(COLUMNS_KEY, next.join(","));
    } else {
      window.localStorage.removeItem(COLUMNS_KEY);
    }
  } catch {
    // Kept for this visit only.
  }
  tell();
}

/** What the table shows of a trip. A trip that is over has only what its people know of it. */
type LineTrip = Pick<
  Departure,
  "clientName" | "jobCardId" | "jobCode" | "passportsRunningOut" | "steps" | "travelBatchId"
> &
  Partial<Pick<Departure, "passportsVisaDeskChecked">>;
export interface PersonLine {
  person: Person;
  trip: LineTrip;
}
export const tripOfPerson = ({
  clientName,
  jobCardId,
  jobCode,
  travelBatchId,
}: Person): LineTrip => ({
  clientName,
  jobCardId,
  jobCode,
  passportsRunningOut: [],
  steps: [],
  travelBatchId: travelBatchId || null,
});

const ENDING_SOON = "Ending soon";
/** What is said of a passport whose day needs somebody, before anything else. */
const PASSPORT_DAY_WORDS = {
  ended: "Has ended",
  endingSoon: ENDING_SOON,
  endsBeforeTripOver: ENDING_SOON,
  looksWrong: "Dates look wrong",
} satisfies Record<LineTrip["passportsRunningOut"][number]["state"], string>;
function passportText({ person, trip }: PersonLine) {
  const found = trip.passportsRunningOut.find(({ id }) => id === person.id);
  return found ? (lookUp(PASSPORT_DAY_WORDS, found.state) ?? ENDING_SOON) : passportWord(person);
}
const visaText = ({ person }: PersonLine) =>
  person.visaRequired
    ? visaWord(person.visaStatus)
    : recorded(person, "visaRequired", "No visa needed");

/**
 * What a column or a filter asks of the reader. "expiry" is wider than "passports": Ticketing books
 * against the date (owner's decision, 7 November 2026) and sees nothing else of a passport. "received"
 * is for those alone, because the passport's own state says more to the others. "managers" is the right to
 * the page of tour managers: its calling board was the one place that showed the guest type to lookers.
 */
type Need = "expiry" | "managers" | "passports" | "payment" | "received" | "rooming";
type TableReader = Pick<
  TripReader,
  "readsExpiry" | "readsPassports" | "seesManagers" | "seesPayment" | "seesRooming"
>;
function isMet(
  need: Need | undefined,
  { readsExpiry, readsPassports, seesManagers, seesPayment, seesRooming }: TableReader
) {
  switch (need) {
    case "payment":
      return seesPayment;
    case "managers":
      return seesManagers;
    case "rooming":
      return seesRooming;
    case "passports":
      return readsPassports;
    case "expiry":
      return readsExpiry;
    case "received":
      return readsExpiry && !readsPassports;
    default:
      return true;
  }
}

export interface PeopleColumn {
  id: string;
  label: string;
  needs?: Need;
  /** What the column sorts by, when that is not what stands in the cell. */
  order?: (line: PersonLine) => string;
  /** What stands in the cell, and what the column sorts by. */
  text: (line: PersonLine) => string;
  tone?: (text: string) => "act" | "go" | "ok" | "";
}
const TONES = {
  Applied: "go",
  Compared: "ok",
  "Dates look wrong": "act",
  "Ending soon": "act",
  Granted: "ok",
  "Has ended": "act",
  Missing: "act",
  "No picture": "act",
  "No room": "act",
  Refused: "act",
  "To correct": "act",
} satisfies Record<string, "act" | "go" | "ok">;
const tone = (text: string) => lookUp(TONES, text) ?? "";

const A_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** "23 June 2032". What an old sheet left that is no day stays as it is. */
const dayOf = (text: string) => (A_DAY.test(text) ? fullDay(text) : text);

const PEOPLE_COLUMNS: readonly PeopleColumn[] = [
  { id: "trip", label: "Trip", text: ({ trip }) => trip.clientName },
  {
    id: "group",
    label: "Group",
    text: ({ person }) => groupLabel(person.travelBatchCode, person.travelBatchReference),
  },
  { id: "passport", label: "Passport", needs: "passports", text: passportText, tone },
  {
    id: "received",
    label: "Passport",
    needs: "received",
    text: ({ person }) => (person.passportStatus === "Received" ? "Received" : "Not received"),
  },
  { id: "visa", label: "Visa", text: visaText, tone },
  { id: "ticket", label: "Ticket", text: ({ person }) => person.ticketStatus },
  {
    id: "room",
    label: "Room",
    needs: "rooming",
    // Before the first room is given, nobody is missing one.
    text: ({ person, trip }) =>
      person.room ||
      (trip.steps.some(({ done, step }) => step === "rooms" && done > 0) ? "No room" : ""),
    tone,
  },
  {
    id: "kind",
    label: "Kind of room",
    text: ({ person }) => kindOfRoom(person),
  },
  { id: "call", label: "Welcome call", text: ({ person }) => callWord(person.callingStatus) },
  {
    id: "food",
    label: "Food",
    text: ({ person }) => recorded(person, "foodPreference", person.foodPreference),
  },
  { id: "hub", label: "Leaves from", text: ({ person }) => person.travelHub },
  { id: "phone", label: "Phone", text: ({ person }) => person.contactNo },
  { id: "mail", label: "Email", text: ({ person }) => person.email },
  {
    id: "guest",
    label: "Guest type",
    needs: "managers",
    text: ({ person }) => recorded(person, "guestType", person.guestType),
  },
  {
    id: "pay",
    label: "Who pays",
    needs: "payment",
    text: ({ person }) => recorded(person, "paymentType", person.paymentType),
  },
  {
    id: "exp",
    label: "Passport runs out",
    needs: "expiry",
    order: ({ person }) => person.passportExpiryDate,
    text: ({ person }) => dayOf(person.passportExpiryDate),
  },
  {
    id: "note",
    label: "Special requests",
    needs: "rooming",
    text: ({ person }) => person.specialRequests,
  },
];

export function allowedColumns(reader: TableReader, isOneTrip: boolean) {
  return PEOPLE_COLUMNS.filter(
    ({ id, needs }) => !(isOneTrip && id === "trip") && isMet(needs, reader)
  );
}
export function shownColumns(
  reader: TableReader,
  isOneTrip: boolean,
  saved: readonly string[] | null,
  hasGroups: boolean
) {
  const wanted = new Set(saved ?? (reader.readsPassports ? FIRST_COLUMNS : LOOKING_COLUMNS));
  return allowedColumns(reader, isOneTrip).filter(
    ({ id }) => (wanted.has(id) || id === "trip") && (id !== "group" || hasGroups)
  );
}

export interface PeopleFilter {
  fits: (line: PersonLine, value: string) => boolean;
  id: string;
  label: string;
  needs?: Need;
  options: readonly string[];
}
/** The office still has something to do for these visas. */
export const NOT_SETTLED = "Still to come";
const UNSETTLED_VISAS = new Set<string>(PENDING_VISA_STATUSES);
function fitsVisa(line: PersonLine, value: string) {
  return value === NOT_SETTLED
    ? line.person.visaRequired && UNSETTLED_VISAS.has(line.person.visaStatus)
    : visaText(line) === value;
}

/** How long a passport still lasts, by the travel day and six months after it. */
const EXPIRY_WORDS = {
  critical: "Cannot travel",
  expired: "Has run out",
  ok: "Long enough",
  unknown: "Not known",
  warning: "Renew soon",
} satisfies Record<string, string>;
function expiryText({ person, trip }: PersonLine) {
  const { level } = getPassportExpiryInfo({
    expiryDate: person.passportExpiryDate,
    travelDate: person.travelStartDate || person.travelDate,
  });
  // The visa desk said that they can travel, and a passport that ends so soon is still to renew.
  const isChecked = trip.passportsVisaDeskChecked?.some((id) => id === person.id);
  return lookUp(EXPIRY_WORDS, level === "critical" && isChecked ? "warning" : level);
}

const PEOPLE_FILTERS: readonly PeopleFilter[] = [
  {
    fits: (line, value) => passportText(line) === value,
    id: "passport",
    label: "Passport",
    needs: "passports",
    options: [
      "Missing",
      "No picture",
      "Not compared",
      "To correct",
      "Compared",
      PASSPORT_DAY_WORDS.looksWrong,
      PASSPORT_DAY_WORDS.endingSoon,
      PASSPORT_DAY_WORDS.ended,
    ],
  },
  {
    fits: (line, value) => expiryText(line) === value,
    id: "expiry",
    label: "Passport runs out",
    needs: "expiry",
    options: [
      EXPIRY_WORDS.critical,
      EXPIRY_WORDS.warning,
      EXPIRY_WORDS.expired,
      EXPIRY_WORDS.ok,
      EXPIRY_WORDS.unknown,
    ],
  },
  {
    fits: fitsVisa,
    id: "visa",
    label: "Visa",
    options: [
      "Not started",
      "Getting ready",
      "Applied",
      "Granted",
      "Refused",
      "No visa needed",
      "Not recorded",
      NOT_SETTLED,
    ],
  },
  {
    fits: ({ person }, value) => (person.room ? "Has a room" : "No room") === value,
    id: "room",
    label: "Room",
    needs: "rooming",
    options: ["No room", "Has a room"],
  },
  {
    fits: ({ person }, value) => callWord(person.callingStatus) === value,
    id: "call",
    label: "Welcome call",
    options: ["Not called", "Called", "No answer"],
  },
  {
    fits: ({ person }, value) =>
      recorded(person, "foodPreference", person.foodPreference) === value,
    id: "food",
    label: "Food",
    options: [...FOOD_CHOICES, "Not recorded"],
  },
  {
    fits: ({ person }, value) => {
      if (value === "Children") {
        return person.isMinor === true;
      }
      return isGoing(person) === (value === "Travelling");
    },
    id: "who",
    label: "Who",
    options: ["Children", "Travelling", "Not travelling"],
  },
];
export const allowedFilters = (reader: TableReader) =>
  PEOPLE_FILTERS.filter(({ needs }) => isMet(needs, reader));

export const isNarrowed = ({ filters, search }: PeopleView) =>
  search.trim() !== "" || Object.values(filters).some(Boolean);

/** Who needs something stands on top; people who do not travel stand last. */
function rank({ person }: PersonLine) {
  if (!isGoing(person)) {
    return 3;
  }
  return person.passportCheckStatus === "none" ? 0 : 1;
}

/** `keepsOrder`: without a chosen sort the lines stay as they came, so more can follow below. */
export function linesOnShow(
  lines: readonly PersonLine[],
  { filters, search, sort, sortsDown }: PeopleView,
  keepsOrder = false
) {
  const words = search.trim().toLowerCase();
  const active = PEOPLE_FILTERS.filter(({ id }) => filters[id]);
  const { group = "", hub = "" } = filters;
  const fits = (line: PersonLine) =>
    (!words ||
      `${line.person.fullName} ${line.person.contactNo} ${line.trip.clientName} ${line.trip.jobCode}`
        .toLowerCase()
        .includes(words)) &&
    active.every((filter) => filter.fits(line, filters[filter.id] ?? "")) &&
    (!group || line.person.travelBatchId === group) &&
    (!hub || line.person.travelHub === hub);
  const byName = (left: PersonLine, right: PersonLine) =>
    left.person.fullName.localeCompare(right.person.fullName);
  const column = PEOPLE_COLUMNS.find(({ id }) => id === sort);
  const order = column?.order ?? column?.text;
  const turn = sortsDown ? -1 : 1;
  const fitting = lines.filter(fits);
  if (keepsOrder && !sort) {
    return fitting;
  }
  return fitting.sort((left, right) => {
    if (sort === "name") {
      return byName(left, right) * turn;
    }
    return order
      ? order(left).localeCompare(order(right)) * turn || byName(left, right)
      : rank(left) - rank(right) || byName(left, right);
  });
}

interface TableLines {
  /** Everybody is here, so a number of them is the true one. */
  isWhole: boolean;
  lines: readonly PersonLine[];
}
/** The lines each table has now, for the panels that act on them. */
const tables = new Map<string, TableLines>();
const NO_LINES: TableLines = { isWhole: false, lines: [] };
const tableListeners = new Set<() => void>();
export function noteTableLines(key: string, now: TableLines) {
  tables.set(key, now);
  for (const listener of tableListeners) {
    listener();
  }
}
const readLines = (key: string) => tables.get(key) ?? NO_LINES;
const watchTables = (listener: () => void) => {
  tableListeners.add(listener);
  return () => {
    tableListeners.delete(listener);
  };
};
export const useTableLines = (key: string) =>
  useSyncExternalStore(
    watchTables,
    () => readLines(key),
    () => NO_LINES
  );
