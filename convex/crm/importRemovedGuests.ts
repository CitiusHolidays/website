import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { sha256Hex } from "../lib/customerAppSignIn";
import { isNumberedKey } from "./importProcessor";
import type { InternalPassengerImportRow } from "./importRows";
import { passportHashesOf } from "./importWorkerPolicy";

/**
 * A sheet does not bring back a guest whom staff deleted. The import's own receipts name the guest it
 * gave each passport number to; when that guest is gone, staff removed them. For a guest without a
 * number, the deletion leaves a hash of the row that added them.
 */
const REMOVED_ON = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "Asia/Kolkata",
});
export const removedGuestMessage = (removedAt: number | null) =>
  `This guest was removed from this Job Card${removedAt === null ? "" : ` on ${REMOVED_ON.format(removedAt)}`}, so the row is not added.`;

const importKeyHash = (jobCardId: Id<"jobCards">, importKey: string) =>
  sha256Hex(`removed-guest:${jobCardId}:${importKey}`);

export async function rememberRemovedGuest(
  ctx: MutationCtx,
  { importKey, jobCardId }: Doc<"travellers">
) {
  if (!importKey || isNumberedKey(importKey)) {
    return;
  }
  await ctx.db.insert("removedImportGuests", {
    importKeyHash: await importKeyHash(jobCardId, importKey),
    jobCardId,
    removedAt: Date.now(),
  });
}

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
  for (const { introducedPassports } of batches.flat()) {
    for (const { passportNumberHash, travellerId } of introducedPassports ?? []) {
      guests.set(
        passportNumberHash,
        (guests.get(passportNumberHash) ?? new Set()).add(travellerId)
      );
    }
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
      if (row.passportNumberHash) {
        const ids = passportHashesOf(row).flatMap((numberHash) => [
          ...(numbered.get(numberHash) ?? []),
        ]);
        const guests = await Promise.all(ids.map((id) => ctx.db.get("travellers", id)));
        const [last] = ids.slice(-1);
        if (last && guests.every((guest) => guest === null)) {
          removed.set(row.id, await deletedAt(ctx, last));
        }
        return;
      }
      const hash = await importKeyHash(jobCardId, row.importKey);
      const mark = await ctx.db
        .query("removedImportGuests")
        .withIndex("by_importKeyHash", (q) => q.eq("importKeyHash", hash))
        .order("desc")
        .first();
      if (mark) {
        removed.set(row.id, mark.removedAt);
      }
    })
  );
  return removed;
}
