import { resolveSiteId } from "../../src/lib/sacredBharat/catalogue";
import {
  mergePlanned,
  type PassportVisit,
  type PlannedItem,
  parseVisitDate,
  pickVisitDate,
  plannedKey,
  resolvePlannedItem,
} from "../../src/lib/sacredBharat/passportDraft";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "../crm/lib/e2eOwnership";
import { indiaCalendarDate } from "../crm/referenceTimePolicy";
import { earnedStamps, hasStampLink, standingMonth } from "./sacredBharatTripStampRules";

type VisitRow = Doc<"sacredBharatVisits">;
type PlannedRow = Doc<"sacredBharatWishlist">;

/** One signed-in person: where new rows go, and every id whose rows are theirs. */
export interface PassportOwner {
  authUserId: string;
  identityIds: string[];
}

/** One place, from however many rows hold it under older ids or a linked sign-in. */
interface VisitGroup {
  extras: VisitRow[];
  keeper: VisitRow;
  merged: Pick<
    VisitRow,
    | "citiusBookingId"
    | "datedAt"
    | "datedBy"
    | "note"
    | "removedAt"
    | "savedAt"
    | "savedBy"
    | "source"
    | "tripAccessId"
    | "visitedAt"
    | "visitedOn"
  >;
  /** The month of the trip behind it. Never saved with the visit, so it goes when the trip does. */
  tripMonth: string | null;
}

/**
 * What a page knew when somebody pressed a button that removes: the version of the passport it had
 * from the server, and its own changes that were still on their way. A removal can arrive late or
 * twice, and must spare everything that was saved after the press.
 */
export interface Seen {
  changes: string[];
  version: number;
}

const wasSeen = (seen: Seen | undefined, savedAt: number, savedBy: string | undefined) =>
  !seen || savedAt <= seen.version || (savedBy !== undefined && seen.changes.includes(savedBy));

/** Dates from before this was kept count from when they were saved. */
const datedAtOf = (row: VisitRow) => row.datedAt ?? (row.visitedOn ? savedAtOf(row) : 0);
const savedAtOf = (row: VisitRow) => row.savedAt ?? row._creationTime;

export async function visitRowsOf(ctx: QueryCtx | MutationCtx, identityIds: string[]) {
  const pages = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("sacredBharatVisits")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
        .collect()
    )
  );
  return pages.flat();
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:?\d{2})$/;

/** A saved date. The first tracker took any text; a full timestamp becomes its day in India. */
function savedDate(text: string | undefined, now: number): string | null {
  const time = text && TIMESTAMP.test(text.trim()) ? Date.parse(text.trim()) : Number.NaN;
  return parseVisitDate(Number.isNaN(time) ? text : indiaCalendarDate(time), now);
}

/** Notes one under another, each once. */
function joinNotes(notes: (string | undefined)[]) {
  const lines: string[] = [];
  for (const note of notes) {
    if (note?.trim() && !lines.some((line) => line === note || line.split("\n").includes(note))) {
      lines.push(note);
    }
  }
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/**
 * A line for the note about a date that gives way to another, unless the new one already says it.
 * This is how a date in free text, or the second date of two old rows, is never lost.
 */
const earlierDate = (old: string | undefined, next: string | undefined) =>
  old && !next?.startsWith(old) ? `Earlier date: ${old}` : undefined;

type SettledRow = VisitRow & { tripMonth: string | null };

/**
 * A stamp whose trip no longer stands (refunded, cancelled, access ended) counts as unlinked, so
 * that it never shows. The row stays as it is until something is saved.
 */
async function settleStamps(ctx: QueryCtx | MutationCtx, rows: VisitRow[]): Promise<SettledRow[]> {
  return await Promise.all(
    rows.map(async (row) => {
      const tripMonth = hasStampLink(row) ? await standingMonth(ctx, row) : null;
      return tripMonth
        ? { ...row, tripMonth }
        : { ...row, citiusBookingId: undefined, tripAccessId: undefined, tripMonth };
    })
  );
}

/** A stamp nothing stands behind any more. The pilgrim does not see it. */
const isFallen = ({ merged }: VisitGroup) =>
  merged.source === "citius_booking" && !hasStampLink(merged);

async function loadVisitGroups(
  ctx: QueryCtx | MutationCtx,
  identityIds: string[],
  now: number
): Promise<Map<string, VisitGroup>> {
  return groupVisitRows(await settleStamps(ctx, await visitRowsOf(ctx, identityIds)), now);
}

/** Rows whose place is no longer known are left out, and stay in the database untouched. */
function groupVisitRows(rows: SettledRow[], now: number): Map<string, VisitGroup> {
  const rowsById = new Map<string, SettledRow[]>();
  const ordered = [...rows].sort(
    (left, right) => left.visitedAt - right.visitedAt || (left._id < right._id ? -1 : 1)
  );
  for (const row of ordered) {
    const id = resolveSiteId(row.templeId);
    if (id) {
      rowsById.set(id, [...(rowsById.get(id) ?? []), row]);
    }
  }
  return new Map(
    Array.from(rowsById, ([id, group]) => {
      const kept = group.filter((row) => row.removedAt === undefined);
      const live = kept.length > 0 ? kept : group;
      const keeper = live.find((row) => row.templeId === id) ?? live[0];
      const linked = live.find(hasStampLink);
      const dated = live.reduce((best, row) => (datedAtOf(row) > datedAtOf(best) ? row : best));
      const newest = live.reduce((best, row) => (savedAtOf(row) > savedAtOf(best) ? row : best));
      const dates = live.flatMap((row) => {
        const text = savedDate(row.visitedOn, now) ?? row.visitedOn?.trim();
        return text ? [text] : [];
      });
      const visitedOn =
        dates.reduce<string | undefined>(
          (best, text) => pickVisitDate(best, parseVisitDate(text, now) ?? undefined),
          undefined
        ) ?? dates[0];
      return [
        id,
        {
          extras: group.filter((row) => row !== keeper),
          keeper,
          merged: {
            citiusBookingId: linked?.citiusBookingId,
            datedAt: datedAtOf(dated),
            datedBy: dated.datedBy,
            note: joinNotes([
              ...live.map((row) => row.note),
              ...dates.map((text) => earlierDate(text, visitedOn)),
            ]),
            removedAt: kept.length > 0 ? undefined : keeper.removedAt,
            savedAt: savedAtOf(newest),
            savedBy: newest.savedBy,
            source: live.every((row) => row.source === "citius_booking")
              ? "citius_booking"
              : "self",
            tripAccessId: linked?.tripAccessId,
            visitedAt: live[0].visitedAt,
            visitedOn,
          },
          tripMonth: linked?.tripMonth ?? null,
        },
      ];
    })
  );
}

/** The visited places of one person, each once, under today's ids, newest first. */
export async function loadVisits(ctx: QueryCtx | MutationCtx, identityIds: string[]) {
  return (await loadVersionedVisits(ctx, identityIds)).visits;
}

/** The same, and when the newest visit or date was saved. */
export async function loadVersionedVisits(ctx: QueryCtx | MutationCtx, identityIds: string[]) {
  const now = Date.now();
  const groups = Array.from(await loadVisitGroups(ctx, identityIds, now));
  const shown = groups.filter(
    ([, group]) => group.merged.removedAt === undefined && !isFallen(group)
  );
  const visits = shown
    .map(([templeId, { merged, tripMonth }]) => ({
      // A pilgrim's own date always stands, and so does their choice to have none.
      isTripDate: tripMonth !== null && !merged.datedAt,
      note: merged.note ?? null,
      source: merged.source ?? ("self" as const),
      templeId,
      visitedAt: merged.visitedAt,
      visitedOn: merged.datedAt ? parseVisitDate(merged.visitedOn, now) : tripMonth,
    }))
    .sort(
      (left, right) =>
        right.visitedAt - left.visitedAt || left.templeId.localeCompare(right.templeId)
    );
  // What is hidden counts too: a date chosen after this must not lose to one that nobody sees.
  const times = groups.flatMap(([, { merged }]) => [merged.savedAt ?? 0, merged.datedAt ?? 0]);
  return { version: Math.max(0, ...times), visits };
}

async function writeGroup(
  ctx: MutationCtx,
  templeId: string,
  { extras, keeper }: VisitGroup,
  next: VisitGroup["merged"]
) {
  const changed =
    keeper.templeId !== templeId ||
    keeper.citiusBookingId !== next.citiusBookingId ||
    keeper.tripAccessId !== next.tripAccessId ||
    keeper.note !== next.note ||
    keeper.removedAt !== next.removedAt ||
    datedAtOf(keeper) !== next.datedAt ||
    keeper.datedBy !== next.datedBy ||
    savedAtOf(keeper) !== next.savedAt ||
    keeper.savedBy !== next.savedBy ||
    (keeper.source ?? "self") !== next.source ||
    keeper.visitedAt !== next.visitedAt ||
    keeper.visitedOn !== next.visitedOn;
  await Promise.all([
    ...extras.map((row) => ctx.db.delete("sacredBharatVisits", row._id)),
    ...(changed
      ? [patchWithE2eOwnership(ctx, "sacredBharatVisits", keeper._id, { ...next, templeId })]
      : []),
  ]);
}

/** The date that stands after a mark, and who chose it. */
function datingOf(
  group: VisitGroup,
  { change, seen, visitedOn }: { change?: string; seen?: Seen; visitedOn?: string | null },
  now: number
) {
  const { datedAt, datedBy, visitedOn: known } = group.merged;
  return visitedOn === undefined || hasNewerDate(group, seen)
    ? { datedAt, datedBy, visitedOn: known }
    : { datedAt: now, datedBy: change, visitedOn: visitedOn ?? undefined };
}

const firstDate = (
  visitedOn: string | null | undefined,
  change: string | undefined,
  now: number
) => (visitedOn === undefined ? { datedAt: 0 } : { datedAt: now, datedBy: change });

const isSpared = ({ merged }: VisitGroup, seen: Seen | undefined) =>
  !wasSeen(seen, merged.savedAt ?? 0, merged.savedBy);

/**
 * When a visit counts as saved. A mark that arrives late, on top of one it had not seen, leaves the
 * newer time alone: otherwise a removal pressed just after the late mark would take both.
 */
function stampOf(group: VisitGroup, by: { change?: string; seen?: Seen }, now: number) {
  const { removedAt, savedAt, savedBy } = group.merged;
  const isNewer = removedAt === undefined && !isFallen(group) && isSpared(group, by.seen);
  return isNewer ? { savedAt, savedBy } : { savedAt: now, savedBy: by.change };
}

/** Somebody chose the date after this page last looked, so an older choice must not replace it. */
const hasNewerDate = ({ merged }: VisitGroup, seen: Seen | undefined) =>
  merged.removedAt === undefined && !wasSeen(seen, merged.datedAt ?? 0, merged.datedBy);

/**
 * What ties a place to a trip again when the pilgrim marks one they had taken off. Without it,
 * taking it off once more would leave nothing to remember that by.
 */
async function linkOf(
  ctx: MutationCtx,
  { identityIds }: PassportOwner,
  templeId: string,
  { merged }: VisitGroup,
  now: number
) {
  return merged.removedAt === undefined
    ? null
    : (await earnedStamps(ctx, identityIds, now)).get(templeId)?.link;
}

/**
 * Marks one place visited, or edits its date and note. `null` clears a date; leaving it out keeps
 * it. Writing on a trip stamp leaves it a stamp. Marking it with neither makes it the pilgrim's own.
 */
export async function saveVisit(
  ctx: MutationCtx,
  owner: PassportOwner,
  visit: {
    change?: string;
    note?: string;
    seen?: Seen;
    templeId: string;
    visitedOn?: string | null;
  },
  now: number
) {
  const group = (await loadVisitGroups(ctx, owner.identityIds, now)).get(visit.templeId);
  if (group) {
    const { merged } = group;
    const isShown = merged.removedAt === undefined && !isFallen(group);
    const isEdit = visit.note !== undefined || visit.visitedOn !== undefined;
    const dating = datingOf(group, visit, now);
    const { visitedOn } = dating;
    const note = visit.note === undefined ? merged.note : visit.note.trim();
    // What the pilgrim could not see here is kept beside what they write now.
    const isReadable = isShown && parseVisitDate(merged.visitedOn, now) !== null;
    await writeGroup(ctx, visit.templeId, group, {
      ...merged,
      note: joinNotes([
        isShown ? undefined : merged.note,
        note,
        isReadable || visitedOn === merged.visitedOn
          ? undefined
          : earlierDate(merged.visitedOn, visitedOn),
      ]),
      ...dating,
      removedAt: undefined,
      ...stampOf(group, visit, now),
      ...(await linkOf(ctx, owner, visit.templeId, group, now)),
      source: isShown && isEdit ? merged.source : "self",
    });
    return;
  }
  await insertWithE2eOwnership(ctx, "sacredBharatVisits", {
    authUserId: owner.authUserId,
    ...firstDate(visit.visitedOn, visit.change, now),
    note: visit.note?.trim() || undefined,
    savedAt: now,
    savedBy: visit.change,
    source: "self",
    templeId: visit.templeId,
    visitedAt: now,
    visitedOn: visit.visitedOn ?? undefined,
  });
}

async function removeGroup(ctx: MutationCtx, templeId: string, group: VisitGroup, now: number) {
  if (isFallen(group)) {
    return;
  }
  if (hasStampLink(group.merged)) {
    await writeGroup(ctx, templeId, group, {
      ...group.merged,
      citiusBookingId: undefined,
      datedAt: 0,
      datedBy: undefined,
      note: undefined,
      removedAt: now,
      source: "citius_booking",
      tripAccessId: undefined,
      visitedOn: undefined,
    });
    return;
  }
  await Promise.all(
    [group.keeper, ...group.extras].map((row) => ctx.db.delete("sacredBharatVisits", row._id))
  );
}

/** Takes a place off the passport. A trip stamp is remembered as removed, without its trip, so it does not come back. */
export async function removeVisit(
  ctx: MutationCtx,
  owner: PassportOwner,
  templeId: string,
  now: number,
  seen?: Seen
) {
  const group = (await loadVisitGroups(ctx, owner.identityIds, now)).get(templeId);
  if (group && !isSpared(group, seen)) {
    await removeGroup(ctx, templeId, group, now);
  }
}

/** Removes in one step every visit and every plan the page had seen, all or none. */
export async function removeEverything(
  ctx: MutationCtx,
  owner: PassportOwner,
  now: number,
  seen: Seen
) {
  const [visits, planned] = await Promise.all([
    loadVisitGroups(ctx, owner.identityIds, now),
    plannedRowsOf(ctx, owner.identityIds),
  ]);
  await Promise.all([
    ...Array.from(visits)
      .filter(([, group]) => !isSpared(group, seen))
      .map(([templeId, group]) => removeGroup(ctx, templeId, group, now)),
    ...Array.from(groupPlannedRows(planned).values()).map(({ rows }) =>
      removePlan(ctx, rows, seen)
    ),
  ]);
}

/** A time for each thing that is saved together, a millisecond apart, so that they keep their order. */
const inTurn = (now: number, index: number, count: number) => now - (count - 1 - index);

/**
 * Adds a guest's visits to an account. The result is the same whichever came first and however
 * often it runs: one row per place, with the best date known for it.
 */
export async function addVisits(
  ctx: MutationCtx,
  owner: PassportOwner,
  visits: PassportVisit[],
  now: number,
  { change, seen }: { change?: string; seen?: Seen } = {}
) {
  const groups = await loadVisitGroups(ctx, owner.identityIds, now);
  const visitById = new Map(visits.map((visit) => [visit.templeId, visit]));
  await Promise.all([
    ...Array.from(groups, async ([templeId, group]) => {
      const { merged } = group;
      const visit = visitById.get(templeId);
      if (!visit) {
        await writeGroup(ctx, templeId, group, merged);
        return;
      }
      const known = parseVisitDate(merged.visitedOn, now) ?? undefined;
      // The best of both, unless the account's date was chosen after this passport was first sent.
      const visitedOn = hasNewerDate(group, seen)
        ? merged.visitedOn
        : (pickVisitDate(known, visit.visitedOn) ?? merged.visitedOn);
      await writeGroup(ctx, templeId, group, {
        ...merged,
        note: joinNotes([
          merged.note,
          known ? undefined : earlierDate(merged.visitedOn, visitedOn),
        ]),
        removedAt: undefined,
        ...stampOf(group, { change, seen }, now),
        ...(await linkOf(ctx, owner, templeId, group, now)),
        ...(visitedOn !== merged.visitedOn && { datedAt: now, datedBy: change }),
        source: "self",
        visitedOn,
      });
    }),
    ...visits
      .filter(({ templeId }) => !groups.has(templeId))
      .map(({ templeId, visitedOn }, index, added) =>
        insertWithE2eOwnership(ctx, "sacredBharatVisits", {
          authUserId: owner.authUserId,
          ...firstDate(visitedOn, change, now),
          savedAt: now,
          savedBy: change,
          source: "self",
          templeId,
          visitedAt: inTurn(now, index, added.length),
          visitedOn,
        })
      ),
  ]);
}

async function plannedRowsOf(ctx: QueryCtx | MutationCtx, identityIds: string[]) {
  const pages = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("sacredBharatWishlist")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
        .collect()
    )
  );
  return pages.flat();
}

/** Planned rows by what they mean today, oldest first. An unknown one is left out and untouched. */
function groupPlannedRows(rows: PlannedRow[]) {
  const groups = new Map<string, { item: PlannedItem; rows: PlannedRow[] }>();
  const ordered = [...rows].sort(
    (left, right) => left.createdAt - right.createdAt || (left._id < right._id ? -1 : 1)
  );
  for (const row of ordered) {
    const item = resolvePlannedItem(row);
    if (item) {
      const key = plannedKey(item);
      groups.set(key, { item, rows: [...(groups.get(key)?.rows ?? []), row] });
    }
  }
  return groups;
}

export async function loadPlanned(ctx: QueryCtx | MutationCtx, identityIds: string[]) {
  const groups = Array.from(groupPlannedRows(await plannedRowsOf(ctx, identityIds)).values());
  const times = groups.flatMap(({ rows }) => rows.map((row) => row._creationTime));
  return {
    version: Math.max(0, ...times),
    wishlist: groups.map(({ item, rows }) => ({ ...item, createdAt: rows[0].createdAt })),
  };
}

/** Takes one thing off the trip list, unless it was put there after the press. */
async function removePlan(ctx: MutationCtx, rows: PlannedRow[], seen: Seen | undefined) {
  if (rows.every((row) => wasSeen(seen, row._creationTime, row.savedBy))) {
    await Promise.all(rows.map((row) => ctx.db.delete("sacredBharatWishlist", row._id)));
  }
}

/** Plans or unplans one place or circuit. Without `planned` it switches. */
export async function setPlanned(
  ctx: MutationCtx,
  owner: PassportOwner,
  item: PlannedItem,
  now: number,
  { change, planned, seen }: { change?: string; planned?: boolean; seen?: Seen } = {}
) {
  const group = groupPlannedRows(await plannedRowsOf(ctx, owner.identityIds)).get(plannedKey(item));
  if (planned ?? !group) {
    if (!group) {
      await insertPlanned(ctx, owner, item, now, change);
    }
    return;
  }
  await removePlan(ctx, group?.rows ?? [], seen);
}

async function insertPlanned(
  ctx: MutationCtx,
  owner: PassportOwner,
  item: PlannedItem,
  now: number,
  savedBy: string | undefined
) {
  await insertWithE2eOwnership(ctx, "sacredBharatWishlist", {
    authUserId: owner.authUserId,
    createdAt: now,
    itemId: item.itemId,
    itemType: item.itemType,
    savedBy,
  });
}

/** Adds a guest's plans, and leaves one row for each thing planned under an older id. */
export async function addPlanned(
  ctx: MutationCtx,
  owner: PassportOwner,
  items: readonly PlannedItem[],
  now: number,
  change?: string
) {
  const groups = groupPlannedRows(await plannedRowsOf(ctx, owner.identityIds));
  await Promise.all([
    ...Array.from(groups.values()).flatMap(({ item, rows: [keeper, ...extras] }) => [
      ...extras.map((row) => ctx.db.delete("sacredBharatWishlist", row._id)),
      ...(keeper.itemId === item.itemId
        ? []
        : [
            patchWithE2eOwnership(ctx, "sacredBharatWishlist", keeper._id, { itemId: item.itemId }),
          ]),
    ]),
    ...mergePlanned(items)
      .filter((item) => !groups.has(plannedKey(item)))
      .map((item, index, added) =>
        insertPlanned(ctx, owner, item, inTurn(now, index, added.length), change)
      ),
  ]);
}
