import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { currentIntroductions, passportHashesOf } from "./earlierImportValues";
import type { InternalPassengerImportRow } from "./importRows";

/**
 * A sheet does not bring back a guest whom staff deleted. The import's own receipts name the guest it
 * gave each passport number to; when that guest is gone, staff removed them. A deletion also erases the
 * guest's details, so it leaves no mark of its own, and a guest without a passport number is not known
 * again.
 */
/** The guests that imports of this Job Card gave each passport number to, by the number's hash. */
async function guestsGivenNumbers(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const operations = await ctx.db
    .query("passengerImportOperations")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  const batches = await Promise.all(
    operations.map(({ _id }) =>
      ctx.db
        .query("passengerImportOperationBatches")
        .withIndex("by_operationId", (q) => q.eq("operationId", _id))
        .collect()
    )
  );
  const guests = new Map<string, Set<Id<"travellers">>>();
  const introduced = batches.flat().flatMap(({ introducedPassports = [] }) => introducedPassports);
  for (const { passportNumberHash, travellerId } of await currentIntroductions(introduced)) {
    guests.set(passportNumberHash, (guests.get(passportNumberHash) ?? new Set()).add(travellerId));
  }
  return guests;
}

/** The day the log has for the deletion of a guest; null when it has none any more. */
async function deletedAt(ctx: QueryCtx, travellerId: Id<"travellers">) {
  const entries = await ctx.db
    .query("activityLogs")
    .withIndex("by_entity", (q) => q.eq("entityType", "traveller").eq("entityId", travellerId))
    .collect();
  return entries.find(({ action }) => action === "deleted")?.createdAt ?? null;
}

/** When staff removed the guest of each row, for rows without a guest on the Job Card, by row id. */
export async function removedRows(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  rows: readonly InternalPassengerImportRow[]
) {
  const removed = new Map<string, number | null>();
  if (rows.length === 0) {
    return removed;
  }
  const numbered = await guestsGivenNumbers(ctx, jobCardId);
  await Promise.all(
    rows.map(async (row) => {
      const ids = passportHashesOf(row).flatMap((numberHash) => [
        ...(numbered.get(numberHash) ?? []),
      ]);
      const guests = await Promise.all(ids.map((id) => ctx.db.get("travellers", id)));
      const [last] = ids.slice(-1);
      if (last && guests.every((guest) => guest === null)) {
        removed.set(row.id, await deletedAt(ctx, last));
      }
    })
  );
  return removed;
}
