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
import { bookingStampStands } from "./sacredBharatTripStampRules";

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
    "citiusBookingId" | "note" | "removedAt" | "source" | "visitedAt" | "visitedOn"
  >;
}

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

function mergeNotes(rows: VisitRow[]) {
  const notes = [...new Set(rows.flatMap(({ note }) => (note?.trim() ? [note] : [])))];
  return notes.length > 0 ? notes.join("\n") : undefined;
}

/** Rows whose place is no longer known are left out, and stay in the database untouched. */
function groupVisitRows(rows: VisitRow[], now: number): Map<string, VisitGroup> {
  const rowsById = new Map<string, VisitRow[]>();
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
      const date = live.reduce<string | undefined>(
        (best, row) => pickVisitDate(best, parseVisitDate(row.visitedOn, now) ?? undefined),
        undefined
      );
      return [
        id,
        {
          extras: group.filter((row) => row !== keeper),
          keeper,
          merged: {
            citiusBookingId: live.find((row) => row.citiusBookingId)?.citiusBookingId,
            note: mergeNotes(live),
            removedAt: kept.length > 0 ? undefined : keeper.removedAt,
            source: live.every((row) => row.source === "citius_booking")
              ? "citius_booking"
              : "self",
            visitedAt: live[0].visitedAt,
            visitedOn: date ?? keeper.visitedOn,
          },
        },
      ];
    })
  );
}

/** A trip stamp whose booking was refunded or cancelled never shows, even before it is cleared. */
async function withoutFallenStamps(ctx: QueryCtx | MutationCtx, rows: VisitRow[]) {
  const standing = await Promise.all(
    rows.map(
      async (row) =>
        row.source !== "citius_booking" ||
        (row.citiusBookingId !== undefined &&
          (await bookingStampStands(ctx, row.citiusBookingId, row.templeId)))
    )
  );
  return rows.filter((_, index) => standing[index]);
}

/** The visited places of one person, each once, under today's ids, newest first. */
export async function loadVisits(ctx: QueryCtx | MutationCtx, identityIds: string[]) {
  const now = Date.now();
  const rows = await withoutFallenStamps(ctx, await visitRowsOf(ctx, identityIds));
  return Array.from(groupVisitRows(rows, now), ([templeId, { merged }]) => ({ merged, templeId }))
    .filter(({ merged }) => merged.removedAt === undefined)
    .map(({ merged, templeId }) => ({
      note: merged.note ?? null,
      source: merged.source ?? ("self" as const),
      templeId,
      visitedAt: merged.visitedAt,
      visitedOn: parseVisitDate(merged.visitedOn, now),
    }))
    .sort(
      (left, right) =>
        right.visitedAt - left.visitedAt || left.templeId.localeCompare(right.templeId)
    );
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
    keeper.note !== next.note ||
    keeper.removedAt !== next.removedAt ||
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

/** Marks one place visited, or edits its date and note. `null` clears a date; leaving it out keeps it. */
export async function saveVisit(
  ctx: MutationCtx,
  owner: PassportOwner,
  visit: { note?: string; templeId: string; visitedOn?: string | null },
  now: number
) {
  const group = groupVisitRows(await visitRowsOf(ctx, owner.identityIds), now).get(visit.templeId);
  const visitedOn =
    visit.visitedOn === undefined ? group?.merged.visitedOn : (visit.visitedOn ?? undefined);
  const note = visit.note === undefined ? group?.merged.note : visit.note.trim() || undefined;
  if (group) {
    await writeGroup(ctx, visit.templeId, group, {
      ...group.merged,
      note,
      removedAt: undefined,
      source: "self",
      visitedOn,
    });
    return;
  }
  await insertWithE2eOwnership(ctx, "sacredBharatVisits", {
    authUserId: owner.authUserId,
    note,
    source: "self",
    templeId: visit.templeId,
    visitedAt: now,
    visitedOn,
  });
}

async function removeGroup(ctx: MutationCtx, templeId: string, group: VisitGroup, now: number) {
  if (group.merged.citiusBookingId) {
    await writeGroup(ctx, templeId, group, {
      ...group.merged,
      note: undefined,
      removedAt: now,
      source: "citius_booking",
    });
    return;
  }
  await Promise.all(
    [group.keeper, ...group.extras].map((row) => ctx.db.delete("sacredBharatVisits", row._id))
  );
}

/** Takes a place off the passport. A trip stamp is remembered as removed so it does not come back. */
export async function removeVisit(
  ctx: MutationCtx,
  owner: PassportOwner,
  templeId: string,
  now: number
) {
  const group = groupVisitRows(await visitRowsOf(ctx, owner.identityIds), now).get(templeId);
  if (group) {
    await removeGroup(ctx, templeId, group, now);
  }
}

/** Empties the passport in one step: every visit and every plan, all or none. */
export async function removeEverything(ctx: MutationCtx, owner: PassportOwner, now: number) {
  const [visits, planned] = await Promise.all([
    visitRowsOf(ctx, owner.identityIds),
    plannedRowsOf(ctx, owner.identityIds),
  ]);
  await Promise.all([
    ...Array.from(groupVisitRows(visits, now), ([templeId, group]) =>
      removeGroup(ctx, templeId, group, now)
    ),
    ...Array.from(groupPlannedRows(planned).values()).flatMap(({ rows }) =>
      rows.map((row) => ctx.db.delete("sacredBharatWishlist", row._id))
    ),
  ]);
}

/**
 * Adds a guest's visits to an account. The result is the same whichever came first and however
 * often it runs: one row per place, with the best date known for it.
 */
export async function addVisits(
  ctx: MutationCtx,
  owner: PassportOwner,
  visits: PassportVisit[],
  now: number
) {
  const groups = groupVisitRows(await visitRowsOf(ctx, owner.identityIds), now);
  const visitById = new Map(visits.map((visit) => [visit.templeId, visit]));
  await Promise.all([
    ...Array.from(groups, ([templeId, group]) => {
      const visit = visitById.get(templeId);
      return writeGroup(
        ctx,
        templeId,
        group,
        visit
          ? {
              ...group.merged,
              removedAt: undefined,
              source: "self",
              visitedOn:
                pickVisitDate(
                  parseVisitDate(group.merged.visitedOn, now) ?? undefined,
                  visit.visitedOn
                ) ?? group.merged.visitedOn,
            }
          : group.merged
      );
    }),
    ...visits
      .filter(({ templeId }) => !groups.has(templeId))
      .map(({ templeId, visitedOn }) =>
        insertWithE2eOwnership(ctx, "sacredBharatVisits", {
          authUserId: owner.authUserId,
          source: "self",
          templeId,
          visitedAt: now,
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
  return Array.from(
    groupPlannedRows(await plannedRowsOf(ctx, identityIds)).values(),
    ({ item, rows }) => ({ ...item, createdAt: rows[0].createdAt })
  );
}

/** Plans or unplans one place or circuit. Without `planned` it switches. */
export async function setPlanned(
  ctx: MutationCtx,
  owner: PassportOwner,
  item: PlannedItem,
  now: number,
  planned?: boolean
) {
  const group = groupPlannedRows(await plannedRowsOf(ctx, owner.identityIds)).get(plannedKey(item));
  if (planned ?? !group) {
    if (!group) {
      await insertPlanned(ctx, owner, item, now);
    }
    return;
  }
  await Promise.all(
    (group?.rows ?? []).map((row) => ctx.db.delete("sacredBharatWishlist", row._id))
  );
}

async function insertPlanned(
  ctx: MutationCtx,
  owner: PassportOwner,
  item: PlannedItem,
  now: number
) {
  await insertWithE2eOwnership(ctx, "sacredBharatWishlist", {
    authUserId: owner.authUserId,
    createdAt: now,
    itemId: item.itemId,
    itemType: item.itemType,
  });
}

/** Adds a guest's plans, and leaves one row for each thing planned under an older id. */
export async function addPlanned(
  ctx: MutationCtx,
  owner: PassportOwner,
  items: readonly PlannedItem[],
  now: number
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
      .map((item) => insertPlanned(ctx, owner, item, now)),
  ]);
}
