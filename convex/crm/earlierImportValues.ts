import { type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { isPlainValue } from "../lib/keyedHashFormat";
import { keyedHashOf } from "../lib/passportPayloadCrypto";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { keepFirst } from "./personalHashKept";

/**
 * Finding what was saved before numbers and import keys were keyed (`keyedHash`), until
 * `crm/personalHashRebuild:rebuild` has run. A sheet's row carries the plain values it would have
 * been saved with in `earlier`, inside the server call only: nothing stores or logs them. Whatever is
 * found by one is written back keyed in the same save.
 *
 * To remove this once the rebuild says `next: null` and its dry run counts nothing: delete this file
 * and every use of `earlier`, which the types then point out. `importKeysOf` and `passportHashesOf`
 * keep their keyed value, and `beginPassengerImportOperation` and the claim lose their `earlier...`
 * arguments.
 */
export const earlierRowValuesValidator = v.object({
  importKey: v.optional(v.string()),
  /** Of the number with its dashes, which are no part of it any more. */
  passportNumberDashedHash: v.optional(v.string()),
  passportNumberHash: v.optional(v.string()),
  passportNumberSpacedHash: v.optional(v.string()),
  /** The key a guest was saved with, where another one finds them now. */
  savedImportKey: v.optional(v.string()),
});
type EarlierRowValues = Infer<typeof earlierRowValuesValidator>;

const known = (values: (string | undefined)[]) => values.flatMap((value) => (value ? [value] : []));

/** Every key a sheet's guest may be saved under on the Job Card, the one saved now first. */
export const importKeysOf = (row: { earlier?: EarlierRowValues; importKey?: string }) =>
  known([row.importKey, row.earlier?.importKey]);

/** What the code of before would have saved for this row: the key, and the hash of the number. */
export const keyOfBefore = (row: { earlier?: EarlierRowValues; importKey: string }) =>
  row.earlier?.savedImportKey ?? row.earlier?.importKey ?? row.importKey;
export const numberHashOfBefore = (row: {
  earlier?: EarlierRowValues;
  passportNumberHash?: string;
}) =>
  row.earlier?.passportNumberDashedHash ??
  row.earlier?.passportNumberHash ??
  row.passportNumberHash;

/** Every hash a row's passport number may be stored under, the one stored now first. */
export const passportHashesOf = (row: {
  earlier?: EarlierRowValues;
  passportNumberHash?: string;
  passportNumberSpacedHash?: string;
}) =>
  known([
    row.passportNumberHash,
    row.passportNumberSpacedHash,
    row.earlier?.passportNumberHash,
    row.earlier?.passportNumberSpacedHash,
    row.earlier?.passportNumberDashedHash,
  ]);

/** A stored number hash as it is stored now, for comparing it with a number that was opened. */
export const currentNumberHash = async (stored: string | undefined) =>
  stored && isPlainValue(stored) ? await keyedHashOf(stored) : stored;

type IntroducedPassports = NonNullable<
  Doc<"passengerImportOperationBatches">["introducedPassports"]
>;
export const currentIntroductions = async (introduced: IntroducedPassports) =>
  await Promise.all(
    introduced.map(async ({ passportNumberHash, travellerId }) => ({
      passportNumberHash: (await currentNumberHash(passportNumberHash)) ?? passportNumberHash,
      travellerId,
    }))
  );

/** `passenger:<Job Card>:<batch>:<check value>` as before, alone or with what follows it. */
export const EARLIER_IMPORT_ID = /^(passenger:[^:]+:\d+:)([0-9a-f]{16})(?=$|:)/i;

/** What an earlier import of the same sheet may be stored under: as before, or rebuilt since. */
export const earlierImportValidator = v.object({
  batches: v.array(v.object({ batchIds: v.array(v.string()), batchIndex: v.number() })),
  sourceDigests: v.array(v.string()),
});
export type EarlierImport = Infer<typeof earlierImportValidator>;

const BATCH_PLACE = /^passenger:[^:]+:(\d+):/;
/** The place of a batch in its sheet, by the server's id of it. */
export function batchIndexFromServerId(batchId: string) {
  const [, place] = BATCH_PLACE.exec(batchId) ?? [];
  return place === undefined ? null : Number(place);
}

/**
 * The import that this sheet started before, when its batches are the same too, now under the
 * sheet's digest of today. So the sheet sent again is answered from its receipts, as it always was,
 * and changes nothing that staff did since. A sheet whose rows are read differently now starts anew.
 */
export async function adoptEarlierImport(
  ctx: MutationCtx,
  earlier: EarlierImport,
  {
    find,
    isSameManifest,
    sourceDigest,
  }: {
    find: (sourceDigest: string) => Promise<Doc<"passengerImportOperations"> | null>;
    isSameManifest: (operation: Doc<"passengerImportOperations">) => boolean;
    sourceDigest: string;
  }
) {
  const found = await Promise.all(earlier.sourceDigests.map(find));
  const operation = found.find((candidate) => candidate !== null);
  if (!(operation && isSameManifest(operation))) {
    return null;
  }
  const batches = await ctx.db
    .query("passengerImportOperationBatches")
    .withIndex("by_operationId", (q) => q.eq("operationId", operation._id))
    .collect();
  const hasOtherRows = batches.some((batch) => {
    const place = batch.batchIndex ?? batchIndexFromServerId(batch.batchId);
    const here = earlier.batches.find(({ batchIndex }) => batchIndex === place);
    return here && !here.batchIds.includes(batch.batchId);
  });
  if (hasOtherRows) {
    return null;
  }
  await Promise.all([
    patchWithE2eOwnership(
      ctx,
      "passengerImportOperations",
      operation._id,
      { sourceDigest },
      { authUserId: operation.initiatedBy }
    ),
    keepFirst(ctx, "imports", operation._id, {
      after: { sourceDigest },
      before: { sourceDigest: operation.sourceDigest },
    }),
  ]);
  return operation;
}

/**
 * Puts a batch of an earlier import, and its receipts, under the batch's id of today. The receipts
 * are looked for under every earlier id: the rebuild comes to them before it comes to the batch, so
 * the two can stand under different ones.
 */
export async function adoptEarlierBatch(
  ctx: MutationCtx,
  batch: Doc<"passengerImportOperationBatches">,
  {
    batchId,
    earlierBatchIds,
    initiatedBy,
  }: { batchId: string; earlierBatchIds: string[]; initiatedBy: string }
) {
  const actor = { authUserId: initiatedBy };
  const renamed = (id: string) => {
    const earlierId = earlierBatchIds.find((earlier) => id.startsWith(earlier));
    return earlierId ? `${batchId}${id.slice(earlierId.length)}` : id;
  };
  const receipts = await Promise.all(
    earlierBatchIds
      .flatMap((id) => [id, `${id}:${batch.operationId}`])
      .map((id) =>
        ctx.db
          .query("crmImportBatches")
          .withIndex("by_batchId", (q) => q.eq("batchId", id))
          .unique()
      )
  );
  await Promise.all(
    receipts.map(async (receipt) => {
      if (receipt) {
        const { batchId: idBefore, errors } = receipt;
        const after = {
          batchId: renamed(idBefore),
          errors: errors.map((error) => ({ ...error, id: renamed(error.id) })),
        };
        await patchWithE2eOwnership(ctx, "crmImportBatches", receipt._id, after, actor);
        await keepFirst(ctx, "receipts", receipt._id, {
          after,
          before: { batchId: idBefore, errors },
        });
      }
    })
  );
  const introducedPassports =
    batch.introducedPassports && (await currentIntroductions(batch.introducedPassports));
  const after = { batchId, introducedPassports };
  await patchWithE2eOwnership(ctx, "passengerImportOperationBatches", batch._id, after, actor);
  await keepFirst(ctx, "batches", batch._id, {
    after,
    before: { batchId: batch.batchId, introducedPassports: batch.introducedPassports },
  });
  return { ...batch, batchId, introducedPassports };
}
