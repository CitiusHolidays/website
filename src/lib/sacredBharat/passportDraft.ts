import { getCircuit, resolveSiteId } from "./catalogue";

/** A visit as the pages, a guest's draft and the server all exchange it. */
export interface PassportVisit {
  templeId: string;
  /** "2024", "2024-05" or "2024-05-17". A month or a year is enough. */
  visitedOn?: string;
}

/** A planned place or circuit. The saved word for a circuit is "trail". */
export interface PlannedItem {
  itemId: string;
  itemType: "temple" | "trail";
}

export interface PassportDraft {
  visits: PassportVisit[];
  wishlist: PlannedItem[];
}

const VISIT_DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const EARLIEST_YEAR = 1900;
/** The furthest a calendar can be ahead of UTC, so today is never refused anywhere. */
const MAX_CLOCK_AHEAD_MS = 14 * 60 * 60 * 1000;

/** A real day, month or year that has begun, or null. */
export function parseVisitDate(value: string | null | undefined, now: number): string | null {
  const text = value?.trim() ?? "";
  const match = VISIT_DATE.exec(text);
  if (!match) {
    return null;
  }
  const [, year, month = "01", day = "01"] = match;
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  const isReal =
    !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${year}-${month}-${day}`);
  const isPast = date.getTime() <= now + MAX_CLOCK_AHEAD_MS;
  return isReal && isPast && Number(year) >= EARLIEST_YEAR ? text : null;
}

/**
 * One date from two, the same whichever comes first and however often it is asked: the more exact
 * one, then the earlier one.
 */
export function pickVisitDate(left?: string, right?: string): string | undefined {
  if (!(left && right)) {
    return left ?? right;
  }
  if (left.length !== right.length) {
    return left.length > right.length ? left : right;
  }
  return left < right ? left : right;
}

/** Known places, each once, under today's ids. A date we cannot read is dropped, not the visit. */
export function mergeVisits(visits: readonly PassportVisit[], now: number): PassportVisit[] {
  const dateById = new Map<string, string | undefined>();
  for (const { templeId, visitedOn } of visits) {
    const id = resolveSiteId(templeId);
    if (id) {
      dateById.set(
        id,
        pickVisitDate(dateById.get(id), parseVisitDate(visitedOn, now) ?? undefined)
      );
    }
  }
  return Array.from(dateById, ([templeId, visitedOn]) =>
    visitedOn ? { templeId, visitedOn } : { templeId }
  );
}

/** What a planned item means today, or null when it was never one of ours. */
export function resolvePlannedItem({ itemId, itemType }: PlannedItem): PlannedItem | null {
  const id = itemType === "temple" ? resolveSiteId(itemId) : (getCircuit(itemId)?.id ?? null);
  return id ? { itemId: id, itemType } : null;
}

export const plannedKey = ({ itemId, itemType }: PlannedItem) => `${itemType}:${itemId}`;

export function mergePlanned(items: readonly PlannedItem[]): PlannedItem[] {
  const byKey = new Map<string, PlannedItem>();
  for (const item of items) {
    const resolved = resolvePlannedItem(item);
    if (resolved) {
      byKey.set(plannedKey(resolved), resolved);
    }
  }
  return [...byKey.values()];
}
