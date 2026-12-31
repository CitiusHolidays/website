import { combineGuestAndServerProgress } from "@/lib/sacredBharat/guestMergeClient";
import {
  type PassportDraft,
  type PassportVisit,
  type PlannedItem,
  plannedKey,
} from "@/lib/sacredBharat/passportDraft";

/*
 * The changes one account has not said yes to, in the order they were made.
 *
 * What the page shows is what the account holds with these on top. So a refused change only has to
 * leave the list, and a change that was never answered is still on it at the next visit. Each list
 * belongs to one person: on a shared computer the next one neither sees it nor sends it.
 */

/**
 * What this page knew when a change was made: the version the account had given, and its own
 * changes without an answer. A removal spares whatever was saved later.
 */
export interface Seen {
  changes: string[];
  version: number;
}

export type Change =
  /** Never kept in the browser: a passport is only ever cleared by the page that asked for it. */
  | { kind: "clear" }
  /** `null` clears the date, and leaving it out keeps the one the account has. */
  | { kind: "mark"; templeId: string; visitedOn?: string | null }
  /** A guest's passport that joins the account. Refused, it stays until another try works. */
  | { draft: PassportDraft; kind: "merge" }
  | { item: PlannedItem; kind: "plan"; planned: boolean }
  | { kind: "unmark"; templeId: string };

export type WaitingChange = Change & { id: string; seen: Seen };

export const nothing = (): PassportDraft => ({ visits: [], wishlist: [] });
export const isEmpty = ({ visits, wishlist }: PassportDraft) =>
  visits.length === 0 && wishlist.length === 0;

function withVisit(passport: PassportDraft, templeId: string, visitedOn?: string | null) {
  const known = passport.visits.find((visit) => visit.templeId === templeId);
  const date = visitedOn === undefined ? known?.visitedOn : visitedOn;
  const next: PassportVisit = date ? { templeId, visitedOn: date } : { templeId };
  return {
    ...passport,
    visits: known
      ? passport.visits.map((visit) => (visit === known ? next : visit))
      : [...passport.visits, next],
  };
}

const withoutVisit = (passport: PassportDraft, id: string): PassportDraft => ({
  ...passport,
  visits: passport.visits.filter(({ templeId }) => templeId !== id),
});

function withPlan(passport: PassportDraft, item: PlannedItem, planned: boolean): PassportDraft {
  const others = passport.wishlist.filter((known) => plannedKey(known) !== plannedKey(item));
  if (!planned) {
    return { ...passport, wishlist: others };
  }
  const isKnown = others.length < passport.wishlist.length;
  return isKnown ? passport : { ...passport, wishlist: [...others, item] };
}

/** The passport after one change. */
export function changed(passport: PassportDraft, change: Change): PassportDraft {
  switch (change.kind) {
    case "clear":
      return nothing();
    case "mark":
      return withVisit(passport, change.templeId, change.visitedOn);
    case "merge":
      return combineGuestAndServerProgress(passport, change.draft);
    case "plan":
      return withPlan(passport, change.item, change.planned);
    default:
      return withoutVisit(passport, change.templeId);
  }
}

/** A guest's passport without the places that a later change has decided about. */
function withoutDecided(draft: PassportDraft, later: Change): PassportDraft {
  switch (later.kind) {
    case "clear":
      return nothing();
    case "merge":
      return draft;
    case "plan":
      return withPlan(draft, later.item, false);
    default:
      return withoutVisit(draft, later.templeId);
  }
}

/** What a merge should send when these later changes went out before it. */
export const stillToMerge = (draft: PassportDraft, sentAlready: readonly Change[]) =>
  sentAlready.reduce(withoutDecided, draft);

/** A guest's passport without everything another one holds. */
export function withoutAll(draft: PassportDraft, gone: PassportDraft): PassportDraft {
  const visited = gone.visits.reduce((rest, { templeId }) => withoutVisit(rest, templeId), draft);
  return gone.wishlist.reduce((rest, item) => withPlan(rest, item, false), visited);
}

/** Whether the later change has decided everything that the older one was about. */
function isOvertaken(older: Change, later: Change): boolean {
  if (later.kind === "clear") {
    return true;
  }
  if (older.kind === "plan" && later.kind === "plan") {
    return plannedKey(older.item) === plannedKey(later.item);
  }
  return "templeId" in older && "templeId" in later && older.templeId === later.templeId;
}

const isRemoval = (change: Change) =>
  change.kind === "unmark" || (change.kind === "plan" && !change.planned);

/**
 * What to send when an account opens, in order. A mark that was undone later is left out: sending
 * it again could cover a newer mark from another device, which the undo would then take away.
 */
export function toSend(list: readonly WaitingChange[]): WaitingChange[] {
  return list.flatMap((change, index): WaitingChange[] => {
    const removals = list.slice(index + 1).filter(isRemoval);
    if (change.kind === "merge") {
      const draft = stillToMerge(change.draft, removals);
      return isEmpty(draft) ? [] : [{ ...change, draft }];
    }
    return removals.some((later) => isOvertaken(change, later)) ? [] : [change];
  });
}

/** The list once the account has said yes to one change. For a merge, `sent` is what it was sent. */
export function accepted(
  list: readonly WaitingChange[],
  change: WaitingChange,
  sent: PassportDraft
): WaitingChange[] {
  // The browser may have had no room for this change itself, so its place in the list is no guide.
  const older = new Set(change.seen.changes);
  return list.flatMap((entry): WaitingChange[] => {
    const isIt = entry.id === change.id;
    if (!(isIt || older.has(entry.id))) {
      return [entry];
    }
    if (entry.kind === "merge") {
      // What the account decided here replaces what an older, refused merge still wanted.
      const draft = isIt ? withoutAll(entry.draft, sent) : withoutDecided(entry.draft, change);
      return isEmpty(draft) ? [] : [{ ...entry, draft }];
    }
    return isIt || isOvertaken(entry, change) ? [] : [entry];
  });
}

/** The list once the account has said no. A guest's passport stays, so that nothing is lost. */
export const refused = (list: readonly WaitingChange[], change: WaitingChange) =>
  list.filter(({ id, kind }) => id !== change.id || kind === "merge");
