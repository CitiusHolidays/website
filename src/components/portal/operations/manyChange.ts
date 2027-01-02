import type { api } from "@convex/_generated/api";
import type { FunctionArgs } from "convex/server";
import { useSyncExternalStore } from "react";
import { isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";
import { isGoing, type Person } from "./useTrip";

/** Above this many people a press asks first, and says how many. */
export const ASKS_ABOVE = 10;

type PutBackField = FunctionArgs<typeof api.crm.putBack.putBack>["field"];
/** What a press for many people can do: set a field, say who travels ("going"), or delete them. */
export type ManyField = PutBackField | "deleted" | "going";

/**
 * A press for many people, noted before the first of them is changed. The server marks everybody it
 * changes with the id of the press, so whom it reached, who has it still and what they had before are all
 * known there. This only holds the words and ids, never a name or a value of a person. It stays in this
 * browser for who pressed, and is cleared after a week or when it is closed.
 */
export interface ManyChange {
  /** While it goes on, the window that makes it says so again and again. */
  aliveAt: number;
  at: number;
  /** Whose press it was: nobody else who uses this browser hears of it. */
  by: string;
  field: ManyField;
  /** The press, as the server knows it. */
  id: string;
  /** Went through to the last one. */
  isFinished: boolean;
  /** "Not travelling", "Visa: Applied". The number of people follows it. */
  label: string;
  /** Whom the press was for, less those it is settled for. */
  people: readonly string[];
  /** What everybody has afterwards. Null: what they had, only that somebody recorded it now. */
  value: string | null;
}

const KEY = "citius:operations:many";
const KEPT_MS = 7 * 86_400_000;
/** Of each member of staff who uses this browser. */
const KEPT = 20;
const BEATS_MS = 2000;
/**
 * Without a word for this long, the window that made it is gone. One that closes says so itself; this is
 * for a crash. A window in the background may only beat once a minute.
 */
const SILENT_MS = 90_000;
const NONE: readonly ManyChange[] = [];

const listeners = new Set<() => void>();
/** The changes that go on now, in this window. */
const running = new Set<string>();
let saved = "";
let changes = NONE;
let shown = NONE;
let shownOf: readonly ManyChange[] | null = null;

const isChange = (one: Partial<ManyChange>): one is ManyChange =>
  isRuntimeNumber(one.at) &&
  isRuntimeNumber(one.aliveAt) &&
  Array.isArray(one.people) &&
  [one.by, one.field, one.id, one.label].every(isRuntimeString);

const isKept = ({ at }: ManyChange) => at > Date.now() - KEPT_MS;

function parse(text: string) {
  try {
    const list: Partial<ManyChange>[] = JSON.parse(text || "[]");
    return list.filter(isChange).filter(isKept);
  } catch {
    return NONE;
  }
}

function read() {
  let text = saved;
  try {
    text = window.localStorage.getItem(KEY) ?? "";
  } catch {
    // A browser that refuses storage keeps them for this visit only.
  }
  if (text !== saved) {
    saved = text;
    changes = parse(text);
  }
  return changes;
}

function tell() {
  for (const listener of listeners) {
    listener();
  }
}

/** The last presses of each person, and every one that still goes on, whoever pressed since. */
function withinLimit(all: readonly ManyChange[]) {
  const counted = new Map<string, number>();
  return all.filter((one) => {
    const count = (counted.get(one.by) ?? 0) + 1;
    counted.set(one.by, count);
    return count <= KEPT || isGoingOn(one);
  });
}

function write(next: readonly ManyChange[]) {
  changes = withinLimit(next);
  saved = JSON.stringify(changes);
  try {
    window.localStorage.setItem(KEY, saved);
  } catch {
    // Kept for this visit only.
  }
  tell();
}

/** What is older than a week leaves the browser, not only the screen. */
export function clearOldChanges() {
  try {
    const text = window.localStorage.getItem(KEY);
    if (text) {
      const kept = parse(text);
      if (JSON.stringify(kept) !== text) {
        write(kept);
      }
    }
  } catch {
    // Nothing is stored here.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

const isGoingOn = ({ aliveAt, id, isFinished }: ManyChange) =>
  !isFinished && (running.has(id) || Date.now() - aliveAt < SILENT_MS);

const lookAgainIn = (after: number) =>
  setTimeout(() => {
    shownOf = null;
    tell();
  }, after);

/**
 * Without those that go on now, here or in another window: nothing true can be said of them yet. And
 * without those of a week ago, also on a page that has been open all that time.
 */
function readShown() {
  const now = read();
  if (shownOf !== now) {
    shownOf = now;
    shown = now.filter((one) => isKept(one) && !isGoingOn(one));
    if (now.some(isGoingOn)) {
      lookAgainIn(SILENT_MS);
    }
    if (shown.length > 0) {
      lookAgainIn(Math.min(...shown.map(({ at }) => at)) + KEPT_MS - Date.now() + 1);
    }
  }
  return shown;
}
/** The changes this member of staff made. */
export function useManyChanges(staffId: string) {
  const all = useSyncExternalStore(subscribe, readShown, () => NONE);
  return all.filter((one) => one.by === staffId && isKept(one));
}
const patch = (id: string, some: Partial<ManyChange>) =>
  write(read().map((one) => (one.id === id ? { ...one, ...some } : one)));

/** The browser asks before the window closes while people are being changed. */
const keepOpen = (event: BeforeUnloadEvent) => event.preventDefault();
/** The window closes all the same: the next one may say at once how far it came. */
const signOff = () => {
  for (const id of running) {
    patch(id, { aliveAt: 0 });
  }
};

/**
 * It is settled for these: taken back, or closed. The rest of the press, such as the people of another
 * trip, can still be taken back where they are shown.
 */
export function forgetPeople(id: string, travellerIds: readonly string[]) {
  const gone = new Set(travellerIds);
  write(
    read().flatMap((one) => {
      const people = one.people.filter((travellerId) => !gone.has(travellerId));
      return one.id === id && people.length === 0 ? [] : [one.id === id ? { ...one, people } : one];
    })
  );
}

/** Hears after every part whom it really changed, as the server answers. */
export type OnReached = (travellerIds: readonly string[]) => void;

/**
 * Notes the change and makes it. `work` sends the id of the press with every part, and says whom the part
 * changed. Somebody who had it by then got it from somebody else and is not said. Answers how many it
 * changed.
 */
export async function noteManyChange<Result>(
  change: Omit<ManyChange, "aliveAt" | "at" | "id" | "isFinished">,
  work: (press: string, onReached: OnReached) => Promise<Result>
) {
  const id = crypto.randomUUID();
  running.add(id);
  window.addEventListener("beforeunload", keepOpen);
  window.addEventListener("pagehide", signOff);
  const now = Date.now();
  write([{ ...change, aliveAt: now, at: now, id, isFinished: false }, ...read()]);
  const beat = setInterval(() => patch(id, { aliveAt: Date.now() }), BEATS_MS);
  const reached = new Set<string>();
  try {
    await work(id, (travellerIds) => {
      for (const travellerId of travellerIds) {
        reached.add(travellerId);
      }
      patch(id, { aliveAt: Date.now() });
    });
    patch(id, { isFinished: true });
  } finally {
    clearInterval(beat);
    running.delete(id);
    // One that stopped here is known to have stopped.
    patch(id, { aliveAt: 0 });
    if (running.size === 0) {
      window.removeEventListener("beforeunload", keepOpen);
      window.removeEventListener("pagehide", signOff);
    }
  }
  return reached.size;
}

/** The mark that goes with a field when nobody had recorded it. */
const GUESSED = {
  foodPreference: "foodPreference",
  guestType: "guestType",
  paymentType: "paymentType",
  roomType: "roomType",
  visaStatus: "visaRequired",
} as const satisfies Partial<Record<ManyField, Person["notRecordedFields"][number]>>;

const isGuessed = (field: ManyField): field is keyof typeof GUESSED => field in GUESSED;

const valueNow = (person: Person, field: ManyField) => {
  if (field === "going") {
    return String(isGoing(person));
  }
  return field === "deleted" ? "" : String(person[field] ?? "");
};
/** Somebody recorded exactly this for them already. */
export const hasValue = (person: Person, field: ManyField, value: string) =>
  valueNow(person, field) === value &&
  !(isGuessed(field) && person.notRecordedFields.includes(GUESSED[field]));

/** What a screen shows of a field for some of these people, empty where nobody recorded it. */
export const valuesSeen = (people: readonly Person[], field: ManyField, ids: readonly string[]) => {
  const wanted = new Set(ids);
  return Object.fromEntries(
    people
      .filter(({ id }) => wanted.has(id))
      .map((person) => [
        person.id,
        hasValue(person, field, valueNow(person, field)) ? valueNow(person, field) : "",
      ])
  );
};

/** Who has now what a change gives, whoever gave it. */
export const whoIsLikeIt = (people: readonly Person[], { field, value }: ManyChange) =>
  people.filter((person) => hasValue(person, field, value ?? valueNow(person, field)));

/**
 * Whom a change reached and who has it still, as the server marked them. Whoever was changed again since,
 * also to the same, is left out: that was somebody's choice.
 */
export const whoHasIt = (people: readonly Person[], { field, id }: ManyChange) =>
  people.filter(({ changedBy }) => changedBy[field] === id);
