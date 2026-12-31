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

export type Change =
  | { kind: "clear" }
  /** `null` clears the date, and leaving it out keeps the one the account has. */
  | { kind: "mark"; templeId: string; visitedOn?: string | null }
  /** A guest's passport that joins the account. Refused, it stays until another try works. */
  | { draft: PassportDraft; kind: "merge" }
  | { item: PlannedItem; kind: "plan"; planned: boolean }
  | { kind: "unmark"; templeId: string };

export type WaitingChange = Change & { id: string };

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

function withoutSent(draft: PassportDraft, sent: PassportDraft): PassportDraft {
  const plans = sent.wishlist.map((item): Change => ({ item, kind: "plan", planned: false }));
  const visits = sent.visits.map(({ templeId }): Change => ({ kind: "unmark", templeId }));
  return stillToMerge(draft, [...plans, ...visits]);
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

/** The list once the account has said yes to one change. For a merge, `sent` is what it was sent. */
export function accepted(
  list: readonly WaitingChange[],
  change: WaitingChange,
  sent: PassportDraft
): WaitingChange[] {
  const at = list.findIndex(({ id }) => id === change.id);
  const entry = list[at];
  if (!entry) {
    return [...list];
  }
  const [older, newer] = [list.slice(0, at), list.slice(at + 1)];
  // What the account decided here replaces what it did not take before. An older "clear" is still
  // to be sent again, and would undo this change, so then this one goes again after it.
  const stillOlder = older.flatMap((one): WaitingChange[] => {
    if (one.kind === "merge") {
      const draft = withoutDecided(one.draft, change);
      return isEmpty(draft) ? [] : [{ ...one, draft }];
    }
    return isOvertaken(one, change) ? [] : [one];
  });
  if (stillOlder.some(({ kind }) => kind === "clear")) {
    return [...stillOlder, entry, ...newer];
  }
  const rest = entry.kind === "merge" ? withoutSent(entry.draft, sent) : nothing();
  return isEmpty(rest)
    ? [...stillOlder, ...newer]
    : [...stillOlder, { draft: rest, id: change.id, kind: "merge" }, ...newer];
}

/** The list once the account has said no. A guest's passport stays, so that nothing is lost. */
export const refused = (list: readonly WaitingChange[], change: WaitingChange) =>
  list.filter(({ id, kind }) => id !== change.id || kind === "merge");
