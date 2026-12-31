import { isJsonObject, type JsonValue } from "../jsonValue";
import { isRuntimeString } from "../runtimeValues";
import {
  mergePlanned,
  mergeVisits,
  type PassportDraft,
  type PassportVisit,
  type PlannedItem,
  plannedKey,
} from "./passportDraft";

/** A guest's passport stays in this browser until they sign in. */
const SACRED_BHARAT_DRAFT_KEY = "citius-sacred-bharat-draft";

const listOf = (value: JsonValue): JsonValue[] => (Array.isArray(value) ? value : []);

function savedVisit(value: JsonValue): PassportVisit[] {
  // The first drafts held bare ids.
  if (isRuntimeString(value)) {
    return [{ templeId: value }];
  }
  if (!(isJsonObject(value) && isRuntimeString(value.templeId))) {
    return [];
  }
  const { templeId, visitedOn } = value;
  return [isRuntimeString(visitedOn) ? { templeId, visitedOn } : { templeId }];
}

function savedPlan(value: JsonValue): PlannedItem[] {
  if (!(isJsonObject(value) && isRuntimeString(value.itemId))) {
    return [];
  }
  const { itemId, itemType } = value;
  return itemType === "temple" || itemType === "trail" ? [{ itemId, itemType }] : [];
}

const emptyDraft = (): PassportDraft => ({ visits: [], wishlist: [] });

export function readGuestDraft(): PassportDraft {
  if (!("window" in globalThis)) {
    return emptyDraft();
  }
  try {
    // SAFETY: JSON text can only hold JSON values.
    const parsed = JSON.parse(
      globalThis.window.localStorage.getItem(SACRED_BHARAT_DRAFT_KEY) ?? "null"
    ) as JsonValue;
    if (!isJsonObject(parsed)) {
      return emptyDraft();
    }
    const visits = [...listOf(parsed.visits), ...listOf(parsed.templeIds)].flatMap(savedVisit);
    return {
      visits: mergeVisits(visits, Date.now()),
      wishlist: mergePlanned(listOf(parsed.wishlist).flatMap(savedPlan)),
    };
  } catch {
    return emptyDraft();
  }
}

export function writeGuestDraft(draft: Partial<PassportDraft>) {
  if (!("window" in globalThis)) {
    return;
  }
  const current = readGuestDraft();
  globalThis.window.localStorage.setItem(
    SACRED_BHARAT_DRAFT_KEY,
    JSON.stringify({
      visits: mergeVisits(draft.visits ?? current.visits, Date.now()),
      wishlist: mergePlanned(draft.wishlist ?? current.wishlist),
    })
  );
}

/** Forgets what the account now holds, and keeps anything another tab added meanwhile. */
export function clearGuestDraft(saved: PassportDraft = readGuestDraft()) {
  if (!("window" in globalThis)) {
    return;
  }
  const dateById = new Map(saved.visits.map((visit) => [visit.templeId, visit.visitedOn]));
  const planned = new Set(saved.wishlist.map(plannedKey));
  const current = readGuestDraft();
  const visits = current.visits.filter(
    ({ templeId, visitedOn }) => !dateById.has(templeId) || dateById.get(templeId) !== visitedOn
  );
  const wishlist = current.wishlist.filter((item) => !planned.has(plannedKey(item)));
  if (visits.length > 0 || wishlist.length > 0) {
    globalThis.window.localStorage.setItem(
      SACRED_BHARAT_DRAFT_KEY,
      JSON.stringify({ visits, wishlist })
    );
  } else {
    globalThis.window.localStorage.removeItem(SACRED_BHARAT_DRAFT_KEY);
  }
}
