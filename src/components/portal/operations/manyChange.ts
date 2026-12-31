import type { api } from "@convex/_generated/api";
import type { FunctionArgs } from "convex/server";
import { useSyncExternalStore } from "react";
import { isRuntimeNumber, isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { isGoing, type Person } from "./useTrip";

/** Above this many people a press asks first, and says how many. */
export const ASKS_ABOVE = 10;

type Before = FunctionArgs<typeof api.crm.putBack.putBack>["people"][number]["before"];
/** What a press for many people can do: set a field, say who travels ("going"), or delete them. */
export type ManyField = keyof Before | "deleted" | "going";

/** What somebody had before the change. */
export interface Earlier {
  /** Nobody had recorded it (ADR 0023). */
  notRecorded: boolean;
  value: string;
}

/**
 * A press for many people, noted before the first of them is changed, and again after every part with
 * whom it reached. Only those can be taken back: somebody else may have given the others the same. It
 * holds ids and earlier values, never a name, stays in this browser for who pressed, and is cleared
 * after a week or when it is closed.
 */
export interface ManyChange {
  /** While it goes on, the window that makes it says so again and again. */
  aliveAt: number;
  at: number;
  before: Readonly<Record<string, Earlier>>;
  /** Whose press it was: nobody else who uses this browser hears of it. */
  by: string;
  field: ManyField;
  id: string;
  /** Went through to the last one. */
  isFinished: boolean;
  /** "Not travelling", "Visa: Applied". The number of people follows it. */
  label: string;
  /** Whom the press changed for certain. */
  reached: readonly string[];
  /** What everybody has afterwards. Null: what they had, only that somebody recorded it now. */
  value: string | null;
}

const KEY = "citius:operations:many";
const KEPT_MS = 7 * 86_400_000;
const KEPT = 5;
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
  isRuntimeObject(one.before) &&
  Array.isArray(one.reached) &&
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

function write(next: readonly ManyChange[]) {
  changes = next.slice(0, KEPT);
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

/** Without those that go on now, here or in another window: nothing true can be said of them yet. */
function readShown() {
  const now = read();
  if (shownOf !== now) {
    shownOf = now;
    shown = now.filter((one) => !isGoingOn(one));
    if (shown.length < now.length) {
      setTimeout(() => {
        shownOf = null;
        tell();
      }, SILENT_MS);
    }
  }
  return shown;
}
/** The changes this member of staff made. */
export function useManyChanges(staffId: string) {
  const all = useSyncExternalStore(subscribe, readShown, () => NONE);
  return all.filter(({ by }) => by === staffId);
}
const patch = (id: string, some: Partial<ManyChange>) =>
  write(read().map((one) => (one.id === id ? { ...one, ...some } : one)));
export const forgetManyChange = (id: string) => write(read().filter((one) => one.id !== id));

/** The browser asks before the window closes while people are being changed. */
const keepOpen = (event: BeforeUnloadEvent) => event.preventDefault();
/** The window closes all the same: the next one may say at once how far it came. */
const signOff = () => {
  for (const id of running) {
    patch(id, { aliveAt: 0 });
  }
};

/** These are as before the press again, so what happens to them from now on is not its doing. */
export function forgetPeople(id: string, travellerIds: readonly string[]) {
  const gone = new Set(travellerIds);
  write(
    read().map((one) =>
      one.id === id
        ? {
            ...one,
            before: Object.fromEntries(
              Object.entries(one.before).filter(([travellerId]) => !gone.has(travellerId))
            ),
            reached: one.reached.filter((travellerId) => !gone.has(travellerId)),
          }
        : one
    )
  );
}

/** Hears after every part whom it really changed, as the server answers. */
export type OnReached = (travellerIds: readonly string[]) => void;

/**
 * Notes the change and makes it. `work` says after every part whom it changed. Somebody who had it by then
 * got it from somebody else and is not said, and a part that did not answer is left to be looked at.
 */
export async function noteManyChange<Result>(
  change: Omit<ManyChange, "aliveAt" | "at" | "id" | "isFinished" | "reached">,
  work: (onReached: OnReached) => Promise<Result>
) {
  const id = crypto.randomUUID();
  running.add(id);
  window.addEventListener("beforeunload", keepOpen);
  window.addEventListener("pagehide", signOff);
  const now = Date.now();
  write([{ ...change, aliveAt: now, at: now, id, isFinished: false, reached: [] }, ...read()]);
  const beat = setInterval(() => patch(id, { aliveAt: Date.now() }), BEATS_MS);
  try {
    await work((travellerIds) => {
      const reached = read().find((one) => one.id === id)?.reached ?? [];
      patch(id, { aliveAt: Date.now(), reached: [...reached, ...travellerIds] });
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
const earlierOf = (person: Person, field: ManyField): Earlier => ({
  notRecorded: isGuessed(field) && person.notRecordedFields.includes(GUESSED[field]),
  value: valueNow(person, field),
});
/** Somebody recorded exactly this for them already. */
export function hasValue(person: Person, field: ManyField, value: string) {
  const now = earlierOf(person, field);
  return now.value === value && !now.notRecorded;
}
/** What these people have now, for the note. */
export const beforeOf = (people: readonly Person[], field: ManyField) =>
  Object.fromEntries(people.map((person) => [person.id, earlierOf(person, field)]));

/** What the change gave this person. */
export const givenBy = ({ before, value }: ManyChange, id: string) =>
  value ?? before[id]?.value ?? "";

/** Who has now what a change gives, whoever gave it. */
export const whoIsLikeIt = (people: readonly Person[], change: ManyChange) =>
  people.filter((person) => hasValue(person, change.field, givenBy(change, person.id)));

/**
 * Whom a change reached and who has it still. Whoever was changed again since is left out: that was
 * somebody's choice. So is whoever got the same from somebody else, and whoever had it before.
 */
export function whoHasIt(people: readonly Person[], change: ManyChange) {
  const reached = new Set(change.reached);
  return whoIsLikeIt(people, change).filter(({ id }) => {
    const earlier = change.before[id];
    return (
      reached.has(id) &&
      earlier !== undefined &&
      !(earlier.value === givenBy(change, id) && !earlier.notRecorded)
    );
  });
}

/** The change for this one person, as the server takes it back. */
export function putBackOf(person: Person, { before, field }: ManyChange) {
  const { notRecorded = false, value = "" } = before[person.id] ?? {};
  // SAFETY: `value` was read from this very field of a person, and the server checks it again.
  return { before: { [field]: value } as Before, notRecorded, travellerId: person.id };
}
