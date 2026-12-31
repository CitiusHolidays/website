import { makeFunctionReference } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import { internalAction, internalMutation, internalQuery } from "../_generated/server";
import { isPlainValue, KEYED_HASH_PREFIX } from "../lib/keyedHashFormat";
import { boundedMigrationLimit } from "../lib/migrationBatch";
import { keyedHashOf, keyedTextHash } from "../lib/passportPayloadCrypto";
import {
  type RebuildPlace,
  type RebuildStage,
  rebuildPlaceValidator,
} from "../lib/travellerImportMarks";
import { assertMigrationSecret } from "../migrationAuth";
import { currentIntroductions, EARLIER_IMPORT_ID } from "./earlierImportValues";
import { keyedImportedValues } from "./importSavedValues";
import {
  normalizePassportNumber,
  passportLastFour,
  passportNumberWithDashes,
} from "./lib/passportFields";
import { payloadNumberHash, readPassportPayload } from "./passportDetailsWrite";
import {
  pauseTravellerImports,
  rebuildPlace,
  resumeTravellerImports,
} from "./travellerImportPause";

/**
 * Turns what was stored about passport numbers and sheets before `keyedHash` into keyed hashes:
 * the hash of a number, the keys sheets gave guests, the check values of earlier imports, and the
 * fingerprints of what the last upload wrote. An
 * import then finds those guests as before. The new value is made from the old one. Only a number is
 * opened, because its hash was made with the dashes and once the spaces that are no part of it now.
 * Every row, count and result stays.
 */

/** What one page would change, and how the rebuild changes it. The dry run only counts. */
interface PagePlan {
  isDone: boolean;
  nextCursor: string;
  /** Numbers whose stored details did not open. They keep their old hash, keyed. */
  notOpened?: number;
  /** Error messages of earlier imports that may quote a person. Nothing changes them. */
  toRead?: number;
  /** Ids in no form known here, which therefore stay as they are. */
  unknownIds?: number;
  writes: ((ctx: MutationCtx) => Promise<void>)[];
  /** Numbers that somebody else on the Job Card has too, but for a space or a dash. Both stay. */
  writtenTwice?: number;
}
interface PageOptions {
  cursor: string | null;
  numItems: number;
}

const planOf = <Row>(
  page: { continueCursor: string; isDone: boolean; page: Row[] },
  writes: PagePlan["writes"]
): PagePlan => ({ isDone: page.isDone, nextCursor: page.continueCursor, writes });

/** The last fours of a number as an older record may have cut them, with one space or dash in it. */
const cutLastFours = (lastFour: string) => [
  lastFour,
  ...[" ", "-"].flatMap((gap) =>
    [1, 2, 3].map((at) => `${lastFour.slice(0, at)}${gap}${lastFour.slice(at)}`.slice(-4))
  ),
];
const SAME_LAST_FOUR_LIMIT = 50;

/** Whether another guest of the same Job Card has the number with this hash, however it is written. */
async function isOnAnotherGuest(
  ctx: QueryCtx,
  { travellerId }: Doc<"passportDetails">,
  { lastFour, passportNumberHash }: { lastFour: string; passportNumberHash: string }
) {
  const [guest, ...found] = await Promise.all([
    ctx.db.get("travellers", travellerId),
    ...cutLastFours(lastFour).map((cut) =>
      ctx.db
        .query("passportDetails")
        .withIndex("by_lastFour", (q) => q.eq("lastFour", cut))
        .take(SAME_LAST_FOUR_LIMIT)
    ),
  ]);
  const others = await Promise.all(
    found
      .flat()
      .filter((other) => other.travellerId !== travellerId)
      .map(async (other) => {
        const holder = await ctx.db.get("travellers", other.travellerId);
        return (
          holder?.jobCardId === guest?.jobCardId &&
          (await payloadNumberHash(other.encryptedPayload)) === passportNumberHash
        );
      })
  );
  return others.includes(true);
}

/**
 * The hash of a number as it is made now, without spaces and dashes, which takes the number itself.
 * Where that would give two guests of a Job Card one hash, nobody is merged, renamed or refused: the
 * old hash is kept, keyed, and the passport check and the next sheet show the two as always.
 */
async function rebuiltNumber(ctx: QueryCtx, details: Doc<"passportDetails">) {
  const kept = { passportNumberHash: await keyedHashOf(details.passportNumberHash ?? "") };
  const number = (await readPassportPayload(details.encryptedPayload))?.number;
  if (!number) {
    return { outcome: "notOpened" as const, patch: kept };
  }
  const compared = normalizePassportNumber(number);
  const patch = {
    lastFour: passportLastFour(compared),
    passportNumberHash: await keyedTextHash(compared),
  };
  const asTyped = await Promise.all(
    [passportNumberWithDashes(number), number.toUpperCase()].map(keyedTextHash)
  );
  // The hash beside it can be the right one already, or not of this number at all.
  if (
    !compared ||
    patch.passportNumberHash === kept.passportNumberHash ||
    !asTyped.includes(kept.passportNumberHash)
  ) {
    return { outcome: "kept" as const, patch: kept };
  }
  return (await isOnAnotherGuest(ctx, details, patch))
    ? { outcome: "writtenTwice" as const, patch: kept }
    : { outcome: "rebuilt" as const, patch };
}

/** Plain hashes are bare hex, so they all sort before the letter that keyed ones start with. */
async function planPassports(ctx: QueryCtx, options: PageOptions) {
  const page = await ctx.db
    .query("passportDetails")
    .withIndex("by_passportNumberHash", (q) =>
      q.gte("passportNumberHash", "0").lt("passportNumberHash", KEYED_HASH_PREFIX)
    )
    .paginate(options);
  const numbers = await Promise.all(
    page.page.map(async (details) => ({ ...(await rebuiltNumber(ctx, details)), _id: details._id }))
  );
  return {
    ...planOf(
      page,
      numbers.map(({ _id, patch }) => async (write) => {
        await write.db.patch("passportDetails", _id, patch);
      })
    ),
    notOpened: numbers.filter(({ outcome }) => outcome === "notOpened").length,
    writtenTwice: numbers.filter(({ outcome }) => outcome === "writtenTwice").length,
  };
}

const isUnknownId = ({ batchId }: { batchId: string }) =>
  isPlainValue(batchId) && !EARLIER_IMPORT_ID.test(batchId);

/** The id of a batch, a receipt or a failed row, with the check value in it keyed. */
async function keyedImportId(id: string) {
  const [found, place, checkValue] = EARLIER_IMPORT_ID.exec(id) ?? [];
  return found ? `${place}${await keyedHashOf(checkValue)}${id.slice(found.length)}` : id;
}

const MAY_QUOTE_A_PERSON =
  /@|Object:|passport:|\b[A-Z]{1,2}\d{6,8}\b|\d{4}-\d{2}-\d{2}|\d{2}[-/]\d{2}[-/]\d{4}|\d{10}/i;

/** An import of long ago could name a failed row by the sheet's key for the guest. */
const A_GUESTS_KEY = /^passport:|\|/;
const isEarlierId = (id: string) =>
  EARLIER_IMPORT_ID.test(id) || (isPlainValue(id) && A_GUESTS_KEY.test(id));
const keyedErrorId = async (id: string) =>
  isPlainValue(id) && A_GUESTS_KEY.test(id) ? await keyedTextHash(id) : await keyedImportId(id);

/** The receipt of a batch: under the batch's id, and since imports are kept apart, the import's. */
async function planReceipts(ctx: QueryCtx, options: PageOptions): Promise<PagePlan> {
  const page = await ctx.db.query("crmImportBatches").paginate(options);
  const earlier = page.page.filter(
    ({ batchId, errors }) => isEarlierId(batchId) || errors.some(({ id }) => isEarlierId(id))
  );
  return {
    ...planOf(
      page,
      earlier.map(({ _id, batchId, errors }) => async (write) => {
        await write.db.patch("crmImportBatches", _id, {
          batchId: await keyedImportId(batchId),
          errors: await Promise.all(
            errors.map(async (error) => ({ ...error, id: await keyedErrorId(error.id) }))
          ),
        });
      })
    ),
    toRead: page.page
      .flatMap(({ errors }) => errors)
      .filter(({ message }) => MAY_QUOTE_A_PERSON.test(message)).length,
    unknownIds: page.page.filter(isUnknownId).length,
  };
}

/** What the last upload wrote on each guest, value by value, as fingerprints. */
async function planImportedValues(ctx: QueryCtx, options: PageOptions) {
  const page = await ctx.db.query("travellers").paginate(options);
  return planOf(
    page,
    page.page.flatMap(({ _id, importedValues }) =>
      importedValues && Object.values(importedValues).some(isPlainValue)
        ? [
            async (write: MutationCtx) => {
              await write.db.patch("travellers", _id, {
                importedValues: await keyedImportedValues(importedValues),
              });
            },
          ]
        : []
    )
  );
}

/** What an import remembers of one batch: its check value and the numbers it gave to guests. */
async function planBatches(ctx: QueryCtx, options: PageOptions) {
  const page = await ctx.db.query("passengerImportOperationBatches").paginate(options);
  const earlier = page.page.filter(
    ({ batchId, introducedPassports = [] }) =>
      EARLIER_IMPORT_ID.test(batchId) ||
      introducedPassports.some(({ passportNumberHash }) => isPlainValue(passportNumberHash))
  );
  const plan = planOf(
    page,
    earlier.map(({ _id, batchId, introducedPassports }) => async (write) => {
      await write.db.patch("passengerImportOperationBatches", _id, {
        batchId: await keyedImportId(batchId),
        introducedPassports:
          introducedPassports && (await currentIntroductions(introducedPassports)),
      });
    })
  );
  return { ...plan, unknownIds: page.page.filter(isUnknownId).length };
}

/** The digest of an earlier import's sheet. The same sheet still finds it (`sheetDigests`). */
async function planImports(ctx: QueryCtx, options: PageOptions) {
  const page = await ctx.db.query("passengerImportOperations").paginate(options);
  const plain = page.page.filter(({ sourceDigest }) => isPlainValue(sourceDigest));
  return planOf(
    page,
    plain.map(({ _id, sourceDigest }) => async (write) => {
      await write.db.patch("passengerImportOperations", _id, {
        sourceDigest: await keyedHashOf(sourceDigest),
      });
    })
  );
}

/** The keys the sheets gave guests, whatever is in them. */
async function planGuests(ctx: QueryCtx, options: PageOptions) {
  const page = await ctx.db.query("travellers").paginate(options);
  return planOf(
    page,
    page.page.flatMap(({ _id, importKey }) =>
      importKey && isPlainValue(importKey)
        ? [
            async (write: MutationCtx) => {
              await write.db.patch("travellers", _id, {
                importKey: await keyedTextHash(importKey),
              });
            },
          ]
        : []
    )
  );
}

const START: RebuildPlace = { cursor: null, stage: "passports" };
interface StagePlan {
  following: RebuildStage | null;
  most: number;
  plan: (ctx: QueryCtx, options: PageOptions) => Promise<PagePlan>;
}
/** How much one page takes, and what comes after the last one. */
const STAGES = {
  batches: { following: "imports", most: 20, plan: planBatches },
  guests: { following: "importedValues", most: 100, plan: planGuests },
  importedValues: { following: null, most: 25, plan: planImportedValues },
  imports: { following: "guests", most: 100, plan: planImports },
  passports: { following: "receipts", most: 100, plan: planPassports },
  receipts: { following: "batches", most: 20, plan: planReceipts },
} satisfies Record<RebuildStage, StagePlan>;

async function planPage(ctx: QueryCtx, { cursor, stage }: RebuildPlace, limit: number | undefined) {
  const { following, most, plan }: StagePlan = STAGES[stage];
  const page = await plan(ctx, { cursor, numItems: boundedMigrationLimit(limit, most) });
  const after: RebuildPlace | null = following && { cursor: null, stage: following };
  return { ...page, next: page.isDone ? after : { cursor: page.nextCursor, stage } };
}

const pageArgs = {
  at: v.optional(rebuildPlaceValidator),
  limit: v.optional(v.number()),
  secret: v.string(),
};
const nextValidator = v.union(rebuildPlaceValidator, v.null());

/**
 * One page. It goes on where the last one stopped, until `next` is null, and changes only what is
 * still plain, so it can stop or run again at any point. Traveller imports are refused from the
 * first page to the last. While one still runs, the page changes nothing and counts it in
 * `importsRunning`.
 */
export const rebuild = internalMutation({
  args: pageArgs,
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    const at = args.at ?? (await rebuildPlace(ctx)) ?? START;
    const importsRunning = await pauseTravellerImports(ctx, at);
    if (importsRunning > 0) {
      return { changed: 0, importsRunning, next: at, writtenTwice: 0 };
    }
    const { next, writes, writtenTwice = 0 } = await planPage(ctx, at, args.limit);
    await Promise.all(writes.map((write) => write(ctx)));
    await (next ? pauseTravellerImports(ctx, next) : resumeTravellerImports(ctx));
    return { changed: writes.length, importsRunning, next, writtenTwice };
  },
  returns: v.object({
    changed: v.number(),
    importsRunning: v.number(),
    next: nextValidator,
    writtenTwice: v.number(),
  }),
});

const previewValidator = v.object({
  next: nextValidator,
  notOpened: v.number(),
  toRead: v.number(),
  unknownIds: v.number(),
  wouldChange: v.number(),
  writtenTwice: v.number(),
});
type Preview = Infer<typeof previewValidator>;

/** One page of the dry run: the same choice as `rebuild`, in a query, which cannot write. */
export const previewPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    const page = await planPage(ctx, args.at ?? START, args.limit);
    const { next, notOpened = 0, toRead = 0, unknownIds = 0, writes, writtenTwice = 0 } = page;
    return { next, notOpened, toRead, unknownIds, wouldChange: writes.length, writtenTwice };
  },
  returns: previewValidator,
});

const previewPageRef = makeFunctionReference<
  "query",
  { at: RebuildPlace; limit?: number; secret: string },
  Preview
>("crm/personalHashRebuild:previewPage");

const countsFields = {
  batches: v.number(),
  guests: v.number(),
  importedValues: v.number(),
  imports: v.number(),
  passports: v.number(),
  receipts: v.number(),
};

const dryRunFields = {
  /** Error messages of earlier imports that may quote a person's details. */
  messagesToRead: v.number(),
  /** Passports whose number does not open. Their old hash is keyed as it is. */
  numbersNotOpened: v.number(),
  /** Numbers that two guests of a Job Card have, but for a space or a dash. Both stay as they are. */
  numbersWrittenTwice: v.number(),
  /** Receipts and batches whose id has no known form. */
  unknownIds: v.number(),
  wouldChange: v.object(countsFields),
};
interface PageArgs {
  limit?: number;
  secret: string;
}

/** The dry run: how many rows of each kind the rebuild would change. Counts only, never a value. */
async function countPlain(ctx: ActionCtx, { limit, secret }: PageArgs) {
  const wouldChange = {
    batches: 0,
    guests: 0,
    importedValues: 0,
    imports: 0,
    passports: 0,
    receipts: 0,
  };
  let messagesToRead = 0;
  let numbersNotOpened = 0;
  let numbersWrittenTwice = 0;
  let unknownIds = 0;
  let at: RebuildPlace | null = START;
  while (at) {
    const { stage }: RebuildPlace = at;
    // biome-ignore lint/performance/noAwaitInLoops: each page goes on where the last one stopped.
    const page: Preview = await ctx.runQuery(previewPageRef, {
      at,
      limit,
      secret,
    });
    wouldChange[stage] += page.wouldChange;
    messagesToRead += page.toRead;
    numbersNotOpened += page.notOpened;
    numbersWrittenTwice += page.writtenTwice;
    unknownIds += page.unknownIds;
    at = page.next;
  }
  return { messagesToRead, numbersNotOpened, numbersWrittenTwice, unknownIds, wouldChange };
}

const manualArgs = { limit: v.optional(v.number()), secret: v.string() };
export const dryRun = internalAction({
  args: manualArgs,
  handler: async (ctx, args) => await countPlain(ctx, args),
  returns: v.object(dryRunFields),
});

interface RebuildStep {
  changed: number;
  importsRunning: number;
  next: RebuildPlace | null;
  writtenTwice: number;
}
const rebuildRef = makeFunctionReference<
  "mutation",
  { limit?: number; secret: string },
  RebuildStep
>("crm/personalHashRebuild:rebuild");
const MOST_TRIES = 5;
const WAIT_MS = 1000;
/** An action may take ten minutes. What is left after eight is for the next run. */
const LONGEST_RUN_MS = 8 * 60_000;
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, WAIT_MS));

/** One page, again when it met another save. What it says no to itself it says no to every time. */
async function rebuildStep(ctx: ActionCtx, args: PageArgs, tries = 1): Promise<RebuildStep> {
  try {
    return await ctx.runMutation(rebuildRef, args);
  } catch (error) {
    if (error instanceof ConvexError || tries >= MOST_TRIES) {
      throw error;
    }
    await wait();
    return await rebuildStep(ctx, args, tries + 1);
  }
}

/**
 * The whole rebuild in one command, with the dry run after it. It goes on where an earlier run
 * stopped, waits for an import that still runs, and says counts only. It is done when `isDone` is
 * true and every count in `left.wouldChange` is 0; otherwise run it again.
 */
export const rebuildAll = internalAction({
  args: manualArgs,
  handler: async (ctx, args) => {
    const startedAt = Date.now();
    let changed = 0;
    let numbersWrittenTwice = 0;
    let secondsWaited = 0;
    let isDone = false;
    while (!isDone && Date.now() - startedAt < LONGEST_RUN_MS) {
      // biome-ignore lint/performance/noAwaitInLoops: each page goes on where the last one stopped.
      const step = await rebuildStep(ctx, args);
      changed += step.changed;
      numbersWrittenTwice += step.writtenTwice;
      isDone = step.next === null;
      if (step.importsRunning > 0) {
        secondsWaited += WAIT_MS / 1000;
        await wait();
      }
    }
    const secondsImportsRefused = Math.ceil((Date.now() - startedAt) / 1000);
    return {
      changed,
      isDone,
      left: await countPlain(ctx, args),
      numbersWrittenTwice,
      secondsImportsRefused,
      secondsWaited,
    };
  },
  returns: v.object({
    changed: v.number(),
    isDone: v.boolean(),
    left: v.object(dryRunFields),
    numbersWrittenTwice: v.number(),
    /** From the first page to the last, with the wait for an import that still ran. */
    secondsImportsRefused: v.number(),
    secondsWaited: v.number(),
  }),
});
