import { isVisaSettled, PENDING_VISA_STATUSES } from "@convex/crm/figureLists";
import { useSyncExternalStore } from "react";
import { type Departure, groupLabel, type TripReader } from "@/lib/portal/tripNeeds";
import { lookUp } from "../lookUp";
import { isGoing, type Person } from "../useTrip";
import { callWord, FOOD_CHOICES, passportWord, recorded, visaWord } from "./peopleWords";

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
const LOOKING_COLUMNS = ["trip", "ticket", "call", "food", "hub"];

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

export interface PersonLine {
  person: Person;
  trip: Departure;
}

function passportText({ person, trip }: PersonLine) {
  return trip.passportsRunningOut.some(({ id }) => id === person.id)
    ? "Runs out too soon"
    : passportWord(person);
}
const visaText = ({ person }: PersonLine) =>
  person.visaRequired
    ? visaWord(person.visaStatus)
    : recorded(person, "visaRequired", "No visa needed");

export interface PeopleColumn {
  id: string;
  label: string;
  needs?: "passports";
  /** What stands in the cell, and what the column sorts by. */
  text: (line: PersonLine) => string;
  tone?: (text: string) => "act" | "go" | "ok" | "";
}
const TONES = {
  Applied: "go",
  Compared: "ok",
  Granted: "ok",
  Missing: "act",
  "No picture": "act",
  "No room": "act",
  Refused: "act",
  "Runs out too soon": "act",
  "To correct": "act",
} satisfies Record<string, "act" | "go" | "ok">;
const tone = (text: string) => lookUp(TONES, text) ?? "";

const PEOPLE_COLUMNS: readonly PeopleColumn[] = [
  { id: "trip", label: "Trip", text: ({ trip }) => trip.clientName },
  {
    id: "group",
    label: "Group",
    text: ({ person }) => groupLabel(person.travelBatchCode, person.travelBatchReference),
  },
  { id: "passport", label: "Passport", needs: "passports", text: passportText, tone },
  { id: "visa", label: "Visa", text: visaText, tone },
  { id: "ticket", label: "Ticket", text: ({ person }) => person.ticketStatus },
  {
    id: "room",
    label: "Room",
    // Before the first room is given, nobody is missing one.
    text: ({ person, trip }) =>
      person.room ||
      (trip.steps.some(({ done, step }) => step === "rooms" && done > 0) ? "No room" : ""),
    tone,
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
    text: ({ person }) => recorded(person, "guestType", person.guestType),
  },
  {
    id: "pay",
    label: "Who pays",
    text: ({ person }) => recorded(person, "paymentType", person.paymentType),
  },
  {
    id: "exp",
    label: "Passport runs out",
    needs: "passports",
    text: ({ person }) => person.passportExpiryDate,
  },
  { id: "note", label: "Special requests", text: ({ person }) => person.specialRequests },
];

type TableReader = Pick<TripReader, "readsPassports" | "seesManagers">;
export function allowedColumns(reader: TableReader, isOneTrip: boolean) {
  return PEOPLE_COLUMNS.filter(
    ({ id, needs }) =>
      !(isOneTrip && id === "trip") && (needs !== "passports" || reader.readsPassports)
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
  needs?: "managers" | "passports";
  options: readonly string[];
}
/** The visas the figure on the home page counts, so its link shows the same people. */
export const NOT_SETTLED = "Still to come";
const UNSETTLED_VISAS = new Set<string>(PENDING_VISA_STATUSES);
/** Whoever the readiness figure of the home page still counts as missing. */
export const NOT_READY = "Not ready";

function fitsVisa(line: PersonLine, value: string) {
  if (value === NOT_READY) {
    return !isVisaSettled(line.person.visaStatus);
  }
  return value === NOT_SETTLED
    ? line.person.visaRequired && UNSETTLED_VISAS.has(line.person.visaStatus)
    : visaText(line) === value;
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
      "Runs out too soon",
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
      NOT_READY,
    ],
  },
  {
    fits: ({ person }, value) => (person.room ? "Has a room" : "No room") === value,
    id: "room",
    label: "Room",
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
  {
    fits: ({ person: { foodPreference, fullName, travelHub } }) =>
      !(fullName && travelHub && foodPreference),
    id: "details",
    label: "Name, food and where they leave from",
    options: ["Something missing"],
  },
  {
    fits: ({ trip }) => !trip.tourManagerName,
    id: "lead",
    label: "Tour manager",
    needs: "managers",
    options: ["None yet"],
  },
];
export const allowedFilters = (reader: TableReader) =>
  PEOPLE_FILTERS.filter(
    ({ needs }) => !needs || (needs === "passports" ? reader.readsPassports : reader.seesManagers)
  );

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
  const turn = sortsDown ? -1 : 1;
  const fitting = lines.filter(fits);
  if (keepsOrder && !sort) {
    return fitting;
  }
  return fitting.sort((left, right) => {
    if (sort === "name") {
      return byName(left, right) * turn;
    }
    return column
      ? column.text(left).localeCompare(column.text(right)) * turn || byName(left, right)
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
