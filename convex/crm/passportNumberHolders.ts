import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { hashPassportNumber } from "../lib/passportPayloadCrypto";
import { currentNumberHash } from "./earlierImportValues";
import { passportLastFour, storedLastFours } from "./lib/passportFields";
import { readPassportPayload } from "./passportDetailsWrite";

/** Who has a passport number, found by its last four and compared whole. */

/** How many records with one last four are looked at before the Job Card's own guests are. */
const SAME_LAST_FOUR_LIMIT = 100;

/** Whether a record holds the number with this hash, however and whenever it was stored. */
export async function holdsNumber(details: Doc<"passportDetails">, passportNumberHash: string) {
  if ((await currentNumberHash(details.passportNumberHash)) === passportNumberHash) {
    return true;
  }
  const number = (await readPassportPayload(details.encryptedPayload))?.number;
  return number !== undefined && (await hashPassportNumber(number)) === passportNumberHash;
}

/**
 * The records with this last four, in every form older versions stored it, or null when a value is
 * shared by so many that they are not worth reading.
 */
export async function recordsWithLastFour(ctx: MutationCtx, lastFour: string) {
  const found = await Promise.all(
    storedLastFours(lastFour).map((stored) =>
      ctx.db
        .query("passportDetails")
        .withIndex("by_lastFour", (q) => q.eq("lastFour", stored))
        .take(SAME_LAST_FOUR_LIMIT)
    )
  );
  return found.some((records) => records.length === SAME_LAST_FOUR_LIMIT) ? null : found.flat();
}

/**
 * Whether somebody else on this guest's trip may have the number too. With a last four so common that
 * its records are not worth reading, somebody may.
 */
export async function mayBeAnothersNumber(
  ctx: MutationCtx,
  guest: Pick<Doc<"travellers">, "_id" | "jobCardId">,
  number: string
) {
  const records = await recordsWithLastFour(ctx, passportLastFour(number));
  if (!records) {
    return true;
  }
  const hash = await hashPassportNumber(number);
  const isAnothers = await Promise.all(
    records.map(async (details) => {
      if (details.travellerId === guest._id || !(await holdsNumber(details, hash))) {
        return false;
      }
      const other = await ctx.db.get("travellers", details.travellerId);
      return other?.jobCardId === guest.jobCardId;
    })
  );
  return isAnothers.includes(true);
}
