import { isJsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeString } from "@/lib/runtimeValues";
import type { PassportDraft, PassportVisit, PlannedItem } from "@/lib/sacredBharat/passportDraft";
import type { Seen, WaitingChange } from "./waiting";

/** Each person's unanswered changes, by their account's id, in this browser. */
const WAITING_KEY = "citius-sacred-bharat-waiting";

const listOf = (value: JsonValue | undefined): JsonValue[] => (Array.isArray(value) ? value : []);

function savedVisit(value: JsonValue): PassportVisit[] {
  if (!(isJsonObject(value) && isRuntimeString(value.templeId))) {
    return [];
  }
  const { templeId, visitedOn } = value;
  return [isRuntimeString(visitedOn) ? { templeId, visitedOn } : { templeId }];
}

function savedItem(value: JsonValue | undefined): PlannedItem[] {
  if (!(isJsonObject(value) && isRuntimeString(value.itemId))) {
    return [];
  }
  const { itemId, itemType } = value;
  return itemType === "temple" || itemType === "trail" ? [{ itemId, itemType }] : [];
}

const savedDraft = (value: JsonValue | undefined): PassportDraft =>
  isJsonObject(value)
    ? {
        visits: listOf(value.visits).flatMap(savedVisit),
        wishlist: listOf(value.wishlist).flatMap(savedItem),
      }
    : { visits: [], wishlist: [] };

/** Without a version, a removal only takes back what this browser sent itself. */
const savedSeen = (value: JsonValue | undefined): Seen =>
  isJsonObject(value)
    ? {
        changes: listOf(value.changes).filter(isRuntimeString),
        version: Number.isFinite(value.version) ? Number(value.version) : 0,
      }
    : { changes: [], version: 0 };

function savedChange(value: JsonValue): WaitingChange[] {
  if (!(isJsonObject(value) && isRuntimeString(value.id))) {
    return [];
  }
  const { id, kind, templeId, visitedOn } = value;
  const seen = savedSeen(value.seen);
  if (kind === "merge") {
    return [{ draft: savedDraft(value.draft), id, kind, seen }];
  }
  if (kind === "plan") {
    return savedItem(value.item).map((item) => ({
      id,
      item,
      kind,
      planned: value.planned === true,
      seen,
    }));
  }
  if (!isRuntimeString(templeId)) {
    return [];
  }
  if (kind === "unmark") {
    return [{ id, kind, seen, templeId }];
  }
  if (kind !== "mark") {
    return [];
  }
  const isDated = visitedOn === null || isRuntimeString(visitedOn);
  return [isDated ? { id, kind, seen, templeId, visitedOn } : { id, kind, seen, templeId }];
}

function readAll(): Map<string, JsonValue> {
  try {
    // SAFETY: JSON text can only hold JSON values.
    const parsed = JSON.parse(window.localStorage.getItem(WAITING_KEY) ?? "null") as JsonValue;
    return new Map(isJsonObject(parsed) ? Object.entries(parsed) : []);
  } catch {
    return new Map();
  }
}

export const readWaiting = (owner: string): WaitingChange[] =>
  listOf(readAll().get(owner)).flatMap(savedChange);

/** Throws when the browser is full or keeps nothing. */
export function writeWaiting(owner: string, changes: readonly WaitingChange[]) {
  const others = [...readAll()].filter(([known]) => known !== owner);
  const kept = changes.filter(({ kind }) => kind !== "clear");
  const next = kept.length > 0 ? [...others, [owner, kept] as const] : others;
  if (next.length > 0) {
    window.localStorage.setItem(WAITING_KEY, JSON.stringify(Object.fromEntries(next)));
  } else {
    window.localStorage.removeItem(WAITING_KEY);
  }
}
