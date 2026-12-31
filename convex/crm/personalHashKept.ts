import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { decryptText, encryptText } from "../lib/passportPayloadCrypto";

/**
 * What the code of before the keyed hashes would have stored in a row, beside what is stored now, so
 * that `personalHashWayBack` can put it back exactly: a renamed guest's key, or a hash of a hash,
 * cannot be worked out again. Every write of such a value goes through `keepOldValue`, in its own
 * transaction: the rebuild, an import, a staff save of a passport. Each value is encrypted under
 * `ENCRYPTION_KEY`, for the old ones are the very thing a copy of the database must not give away.
 *
 * It goes when the way back has used it, when its guest is deleted, or by `forgetOldValues`, and after
 * that nothing is kept any more. Of a deleted guest one thing stays until then: the old hash of their
 * number in the record of the import that added them, where the import reads that staff removed them,
 * as it does without the rebuild.
 */
type Passport = Doc<"passportDetails">;
type Receipt = Doc<"crmImportBatches">;
type Batch = Doc<"passengerImportOperationBatches">;
export interface KeptValues {
  batches: Pick<Batch, "batchId" | "introducedPassports">;
  guests: Pick<Doc<"travellers">, "importKey">;
  importedValues: Pick<Doc<"travellers">, "importedValues">;
  imports: Pick<Doc<"passengerImportOperations">, "sourceDigest">;
  passports: Pick<Passport, "lastFour" | "passportNumberHash">;
  receipts: Pick<Receipt, "batchId" | "errors">;
}
export type KeptStage = keyof KeptValues;
export interface Kept<Stage extends KeptStage> {
  after: KeptValues[Stage];
  before: KeptValues[Stage];
}

const keptOf = (ctx: QueryCtx, stage: KeptStage, rowId: string) =>
  ctx.db
    .query("personalHashKept")
    .withIndex("by_rowId_and_stage", (q) => q.eq("rowId", rowId).eq("stage", stage))
    .first();

/** Whether `forgetOldValues` has run. */
export const isForgotten = async (ctx: QueryCtx) =>
  (await ctx.db
    .query("travellerImportMarks")
    .withIndex("by_kind", (q) => q.eq("kind", "forgotten"))
    .first()) !== null;

/**
 * Keeps, for a row that this transaction writes, what is stored now and what would have been before.
 * A value of before that is still true comes from `oldValue`, so that the first one survives any
 * number of saves.
 */
export async function keepOldValue<Stage extends KeptStage>(
  ctx: MutationCtx,
  stage: Stage,
  rowId: string,
  values: Kept<Stage>
) {
  const [earlier, isOver] = await Promise.all([keptOf(ctx, stage, rowId), isForgotten(ctx)]);
  if (isOver || JSON.stringify(values.after) === JSON.stringify(values.before)) {
    if (earlier) {
      await ctx.db.delete("personalHashKept", earlier._id);
    }
    return;
  }
  const sealed = await encryptText(JSON.stringify(values));
  if (earlier) {
    await ctx.db.patch("personalHashKept", earlier._id, { sealed });
  } else {
    await ctx.db.insert("personalHashKept", { rowId, sealed, stage });
  }
}

/** The same for an id that a row already had: only the first one was ever another. */
export async function keepFirst<Stage extends KeptStage>(
  ctx: MutationCtx,
  stage: Stage,
  rowId: string,
  values: Kept<Stage>
) {
  if (!(await keptOf(ctx, stage, rowId))) {
    await keepOldValue(ctx, stage, rowId, values);
  }
}

/** What was kept of a row, or null. */
export async function oldValue<Stage extends KeptStage>(
  ctx: QueryCtx,
  stage: Stage,
  rowId: string
): Promise<(Kept<Stage> & { id: Doc<"personalHashKept">["_id"] }) | null> {
  const kept = await keptOf(ctx, stage, rowId);
  if (!kept) {
    return null;
  }
  const text = await decryptText(kept.sealed);
  // SAFETY: only `keepOldValue` writes these rows, with the values of their stage, and the encryption
  // proves that nobody changed them since.
  return { ...(JSON.parse(text) as Kept<Stage>), id: kept._id };
}

/** Forgets what was kept of rows that are deleted, for it is personal, too. */
export async function forgetKeptOf(ctx: MutationCtx, rowIds: readonly string[]) {
  await Promise.all(
    rowIds.map(async (rowId) => {
      const kept = await ctx.db
        .query("personalHashKept")
        .withIndex("by_rowId_and_stage", (q) => q.eq("rowId", rowId))
        .collect();
      await Promise.all(kept.map(({ _id }) => ctx.db.delete("personalHashKept", _id)));
    })
  );
}
