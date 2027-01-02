import { makeFunctionReference } from "convex/server";
import { type Infer, v } from "convex/values";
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
import { importKeyOfPerson, textInNumberKey } from "./lib/importKeys";
import {
  comparedPassportNumber,
  passportLastFour,
  passportNumberWithDashes,
} from "./lib/passportFields";
import { passportDetailsOf, payloadNumberHash, readPassportPayload } from "./passportDetailsWrite";
import { keepOldValue } from "./personalHashKept";
import { runPages } from "./personalHashRun";
import { normalizeIsoDate } from "./travellerGuardianPolicy";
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

/** What the rebuild leaves for somebody to know, in counts. */
const noteFields = {
  /** Import keys with a number that the guest's details do not have. They are keyed as they are. */
  keysNotMatching: v.number(),
  /** Passports whose number does not open. Their old hash is keyed as it is. */
  numbersNotOpened: v.number(),
  /** Numbers that two guests of a Job Card have, but for a space or a dash. Both stay as they are. */
  numbersWrittenTwice: v.number(),
  /** Texts such as "TBA" in the place of a number. They stay as written, and lose their hash. */
  textsWithoutNumber: v.number(),
};
const notesValidator = v.object(noteFields);
type RebuildNotes = Infer<typeof notesValidator>;
const NO_NOTES: RebuildNotes = {
  keysNotMatching: 0,
  numbersNotOpened: 0,
  numbersWrittenTwice: 0,
  textsWithoutNumber: 0,
};
const addNotes = (left: RebuildNotes, right: Partial<RebuildNotes>): RebuildNotes => ({
  keysNotMatching: left.keysNotMatching + (right.keysNotMatching ?? 0),
  numbersNotOpened: left.numbersNotOpened + (right.numbersNotOpened ?? 0),
  numbersWrittenTwice: left.numbersWrittenTwice + (right.numbersWrittenTwice ?? 0),
  textsWithoutNumber: left.textsWithoutNumber + (right.textsWithoutNumber ?? 0),
});

/** What one page would change, and how the rebuild changes it. The dry run only counts. */
interface PagePlan {
  isDone: boolean;
  nextCursor: string;
  notes?: Partial<RebuildNotes>;
  /** Error messages of earlier imports that may quote a person. Nothing changes them. */
  toRead?: number;
  /** Ids in no form known here, which therefore stay as they are. */
  unknownIds?: number;
  writes: ((ctx: MutationCtx) => Promise<void>)[];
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
export async function rebuiltNumber(ctx: QueryCtx, details: Doc<"passportDetails">) {
  const kept = { passportNumberHash: await keyedHashOf(details.passportNumberHash ?? "") };
  const number = (await readPassportPayload(details.encryptedPayload))?.number;
  if (!number) {
    return { outcome: "notOpened" as const, patch: kept };
  }
  const compared = comparedPassportNumber(number);
  if (!compared) {
    return {
      outcome: "noNumber" as const,
      patch: { lastFour: undefined, passportNumberHash: undefined },
    };
  }
  const patch = {
    lastFour: passportLastFour(compared),
    passportNumberHash: await keyedTextHash(compared),
  };
  const asTyped = await Promise.all(
    [passportNumberWithDashes(number), number.toUpperCase()].map(keyedTextHash)
  );
  // The hash beside it can be the right one already, or not of this number at all.
  if (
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
    page.page.map(async (details) => {
      const { _id, lastFour, passportNumberHash } = details;
      const { outcome, patch } = await rebuiltNumber(ctx, details);
      return { _id, before: { lastFour, passportNumberHash }, outcome, patch };
    })
  );
  return {
    ...planOf(
      page,
      numbers.map(({ _id, before, patch }) => async (write) => {
        await keepOldValue(write, "passports", _id, { after: { ...before, ...patch }, before });
        const { lastFour, passportNumberHash } = { ...before, ...patch };
        await write.db.patch("passportDetails", _id, { lastFour, passportNumberHash });
      })
    ),
    notes: {
      numbersNotOpened: numbers.filter(({ outcome }) => outcome === "notOpened").length,
      numbersWrittenTwice: numbers.filter(({ outcome }) => outcome === "writtenTwice").length,
      textsWithoutNumber: numbers.filter(({ outcome }) => outcome === "noNumber").length,
    },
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
        const after = {
          batchId: await keyedImportId(batchId),
          errors: await Promise.all(
            errors.map(async (error) => ({ ...error, id: await keyedErrorId(error.id) }))
          ),
        };
        await keepOldValue(write, "receipts", _id, {
          after,
          before: {
            batchId,
            // An id that is a guest's own key has the number in it and could not go with the guest, so
            // it stays keyed. Nothing looks such a row up by its id.
            errors: errors.map((error, at) =>
              A_GUESTS_KEY.test(error.id) ? (after.errors[at] ?? error) : error
            ),
          },
        });
        await write.db.patch("crmImportBatches", _id, after);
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
              const after = { importedValues: await keyedImportedValues(importedValues) };
              await keepOldValue(write, "importedValues", _id, {
                after,
                before: { importedValues },
              });
              await write.db.patch("travellers", _id, after);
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
      const after = {
        batchId: await keyedImportId(batchId),
        introducedPassports:
          introducedPassports && (await currentIntroductions(introducedPassports)),
      };
      const before = { batchId, introducedPassports };
      await keepOldValue(write, "batches", _id, { after, before });
      await write.db.patch("passengerImportOperationBatches", _id, after);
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
      const after = { sourceDigest: await keyedHashOf(sourceDigest) };
      await keepOldValue(write, "imports", _id, { after, before: { sourceDigest } });
      await write.db.patch("passengerImportOperations", _id, after);
    })
  );
}

/**
 * The key a sheet gave a guest, as it is made now. One made from "TBA" becomes the key of somebody
 * without a number, when the guest's own details say "TBA" too.
 */
async function rebuiltKey(
  ctx: QueryCtx,
  { _id, contactNo, fullName }: Doc<"travellers">,
  importKey: string
) {
  const text = textInNumberKey(importKey);
  if (!text) {
    return { importKey };
  }
  const details = await passportDetailsOf(ctx, _id);
  const saved = details && (await readPassportPayload(details.encryptedPayload));
  return saved?.number && saved.number.trim().toUpperCase() === text.trim().toUpperCase()
    ? {
        importKey: importKeyOfPerson({
          contactNo,
          dateOfBirth: normalizeIsoDate(saved.dateOfBirth) ?? "",
          fullName,
        }),
      }
    : { importKey, isNotMatching: true };
}

/** The keys the sheets gave guests, whatever is in them. */
async function planGuests(ctx: QueryCtx, options: PageOptions) {
  const page = await ctx.db.query("travellers").paginate(options);
  const guests = await Promise.all(
    page.page.flatMap((guest) =>
      guest.importKey && isPlainValue(guest.importKey)
        ? [
            rebuiltKey(ctx, guest, guest.importKey).then((key) => ({
              ...key,
              _id: guest._id,
              before: { importKey: guest.importKey },
            })),
          ]
        : []
    )
  );
  return {
    ...planOf(
      page,
      guests.map(({ _id, before, importKey }) => async (write) => {
        const after = { importKey: await keyedTextHash(importKey) };
        await keepOldValue(write, "guests", _id, { after, before });
        await write.db.patch("travellers", _id, after);
      })
    ),
    notes: { keysNotMatching: guests.filter((guest) => "isNotMatching" in guest).length },
  };
}

const NOTHING: PagePlan = { isDone: true, nextCursor: "", writes: [] };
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
  // Nothing of the rebuild is kept in a stage of its own; the way back has this one.
  kept: { following: null, most: 1, plan: () => Promise.resolve(NOTHING) },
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
      return { changed: 0, importsRunning, next: at, notes: NO_NOTES };
    }
    const { next, notes = {}, writes } = await planPage(ctx, at, args.limit);
    await Promise.all(writes.map((write) => write(ctx)));
    await (next ? pauseTravellerImports(ctx, next) : resumeTravellerImports(ctx));
    return { changed: writes.length, importsRunning, next, notes: addNotes(NO_NOTES, notes) };
  },
  returns: v.object({
    changed: v.number(),
    importsRunning: v.number(),
    next: nextValidator,
    notes: notesValidator,
  }),
});

const previewValidator = v.object({
  next: nextValidator,
  notes: notesValidator,
  toRead: v.number(),
  unknownIds: v.number(),
  wouldChange: v.number(),
});
type Preview = Infer<typeof previewValidator>;

/** One page of the dry run: the same choice as `rebuild`, in a query, which cannot write. */
export const previewPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    const page = await planPage(ctx, args.at ?? START, args.limit);
    const { next, notes = {}, toRead = 0, unknownIds = 0, writes } = page;
    return {
      next,
      notes: addNotes(NO_NOTES, notes),
      toRead,
      unknownIds,
      wouldChange: writes.length,
    };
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
  ...noteFields,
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
  let notes = NO_NOTES;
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
    if (stage !== "kept") {
      wouldChange[stage] += page.wouldChange;
    }
    messagesToRead += page.toRead;
    notes = addNotes(notes, page.notes);
    unknownIds += page.unknownIds;
    at = page.next;
  }
  return { messagesToRead, ...notes, unknownIds, wouldChange };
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
  notes: RebuildNotes;
}
const rebuildRef = makeFunctionReference<
  "mutation",
  { limit?: number; secret: string },
  RebuildStep
>("crm/personalHashRebuild:rebuild");
/**
 * The whole rebuild in one command, with the dry run after it. It goes on where an earlier run
 * stopped, waits for an import that still runs, and says counts only. It is done when `isDone` is
 * true and every count in `left.wouldChange` is 0; otherwise run it again.
 */
export const rebuildAll = internalAction({
  args: manualArgs,
  handler: async (ctx, args) => {
    const { seconds: secondsImportsRefused, ...run } = await runPages(
      () => ctx.runMutation(rebuildRef, args),
      addNotes,
      NO_NOTES
    );
    return { ...run, left: await countPlain(ctx, args), secondsImportsRefused };
  },
  returns: v.object({
    changed: v.number(),
    isDone: v.boolean(),
    left: v.object(dryRunFields),
    notes: notesValidator,
    /** From the first page to the last, with the wait for an import that still ran. */
    secondsImportsRefused: v.number(),
    secondsWaited: v.number(),
  }),
});
