import { makeFunctionReference } from "convex/server";
import {
  ConvexError,
  compareValues,
  convexToJson,
  type Infer,
  jsonToConvex,
  type Value,
  v,
} from "convex/values";
import type { Doc, TableNames } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import { internalAction, internalMutation, internalQuery } from "../_generated/server";
import { KEYED_HASH_PREFIX } from "../lib/keyedHashFormat";
import { boundedMigrationLimit } from "../lib/migrationBatch";
import {
  type RebuildPlace,
  type RebuildStage,
  rebuildPlaceValidator,
} from "../lib/travellerImportMarks";
import { assertMigrationSecret } from "../migrationAuth";
import { numberFactsBefore, readPassportPayload } from "./passportDetailsWrite";
import { isForgotten, type Kept, type KeptStage, oldValue } from "./personalHashKept";
import { runPages } from "./personalHashRun";
import { pauseTravellerImports, rebuildPlace } from "./travellerImportPause";

/**
 * The way back from `personalHashRebuild`: puts every value it replaced back as it was, so that the
 * code of before works on the data again. What people changed since stays theirs. Only the hash, key
 * or fingerprint beside it is made anew in the old form, for the old code to find it by. It can stop
 * and go on, and the rebuild can run again after it.
 */

const isKeyed = (value: string | undefined): value is string =>
  value?.includes(KEYED_HASH_PREFIX) ?? false;
/** Alike in every field, in any order. What was kept has no fields that are undefined. */
const isSame = <Stored extends Value | undefined>(left: Stored, right: Stored) =>
  compareValues(left && jsonToConvex(convexToJson(left)), right) === 0;

/** What the old code will not find by its hash, key or id, in counts. */
const noteFields = {
  /** Imports made since the rebuild: the old code starts their sheet anew and finds its guests. */
  importsNotKnownBefore: v.number(),
  /** Records of the last upload that were kept for no write. They stay, and match nothing. */
  valuesLeftOut: v.number(),
  /** Hashes and keys that nothing was kept for. The number and the name still find the guest. */
  valuesNotMadeAnew: v.number(),
};
const notesValidator = v.object(noteFields);
type Notes = Infer<typeof notesValidator>;
const NO_NOTES: Notes = { importsNotKnownBefore: 0, valuesLeftOut: 0, valuesNotMadeAnew: 0 };
const addNotes = (left: Notes, right: Partial<Notes>): Notes => ({
  importsNotKnownBefore: left.importsNotKnownBefore + (right.importsNotKnownBefore ?? 0),
  valuesLeftOut: left.valuesLeftOut + (right.valuesLeftOut ?? 0),
  valuesNotMadeAnew: left.valuesNotMadeAnew + (right.valuesNotMadeAnew ?? 0),
});

/** What becomes of one row; null for a row the way back has nothing to do with. */
interface RowBack {
  note?: keyof Notes;
  /** Absent when the row stays as it is and is only counted. */
  write?: (ctx: MutationCtx) => Promise<void>;
}
interface PageOptions {
  cursor: string | null;
  numItems: number;
}
interface RowPage<Row> {
  continueCursor: string;
  isDone: boolean;
  page: Row[];
}
const planRows = async <Row>(
  page: RowPage<Row>,
  plan: (row: Row) => Promise<(RowBack | null)[] | RowBack | null>
) => {
  const rows = (await Promise.all(page.page.map(plan))).flat().filter((row) => row !== null);
  return {
    isDone: page.isDone,
    nextCursor: page.continueCursor,
    notes: rows.reduce<Notes>(
      (notes, { note }) => (note ? addNotes(notes, { [note]: 1 }) : notes),
      NO_NOTES
    ),
    writes: rows.flatMap(({ write }) => write ?? []),
  };
};

async function passportBack(
  ctx: QueryCtx,
  details: Doc<"passportDetails">
): Promise<RowBack | null> {
  const { _id, lastFour, passportNumberHash } = details;
  const kept = await oldValue(ctx, "passports", _id);
  const isUntouched = kept && isSame({ lastFour, passportNumberHash }, kept.after);
  const number =
    !isUntouched && isKeyed(passportNumberHash)
      ? (await readPassportPayload(details.encryptedPayload))?.number
      : undefined;
  const anew = number ? await numberFactsBefore(number) : null;
  const patch = isUntouched ? kept.before : anew;
  if (!(kept || patch)) {
    return isKeyed(passportNumberHash) ? { note: "valuesNotMadeAnew" } : null;
  }
  return {
    note: !patch && isKeyed(passportNumberHash) ? "valuesNotMadeAnew" : undefined,
    write: async (write) => {
      if (patch) {
        // A field that was absent becomes absent again.
        await write.db.patch("passportDetails", _id, {
          lastFour: patch.lastFour,
          passportNumberHash: patch.passportNumberHash,
        });
      }
      if (kept) {
        await write.db.delete("personalHashKept", kept.id);
      }
    },
  };
}

/** `passenger:<Job Card>:<batch>:<check value>`, whatever follows it. */
const IMPORT_ID = /^passenger:[^:]+:\d+:(?:k1:)?[0-9a-f]+/i;
/** An id under the import's old one: those the rebuild knew by name, later ones by their place. */
function idBack(id: string, renamed: ReadonlyMap<string, string>, base: [string, string]) {
  const [now, before] = base;
  const known = renamed.get(id);
  if (known !== undefined) {
    return known;
  }
  return now && id.startsWith(now) ? `${before}${id.slice(now.length)}` : id;
}
const importBase = (id: string) => IMPORT_ID.exec(id)?.[0] ?? "";

async function receiptBack(
  ctx: QueryCtx,
  receipt: Doc<"crmImportBatches">
): Promise<RowBack | null> {
  const { _id, batchId, errors } = receipt;
  const kept = await oldValue(ctx, "receipts", _id);
  if (!kept) {
    return isKeyed(batchId) ? { note: "importsNotKnownBefore" } : null;
  }
  const { after, before } = kept;
  const renamed = new Map(after.errors.map(({ id }, at) => [id, before.errors[at]?.id ?? id]));
  const base: [string, string] = [importBase(batchId), importBase(before.batchId)];
  return {
    write: async (write) => {
      await write.db.patch("crmImportBatches", _id, {
        batchId: before.batchId,
        errors: isSame(errors, after.errors)
          ? before.errors
          : errors.map((error) => ({ ...error, id: idBack(error.id, renamed, base) })),
      });
      await write.db.delete("personalHashKept", kept.id);
    },
  };
}

type Introduced = NonNullable<Doc<"passengerImportOperationBatches">["introducedPassports"]>;
/** The numbers an import gave to guests as they were before, also of a guest who is gone. */
const introducedBack = (introduced: Introduced, { after, before }: Kept<"batches">) =>
  introduced.map((entry) => {
    const at = after.introducedPassports?.findIndex((candidate) => isSame(candidate, entry)) ?? -1;
    return before.introducedPassports?.[at] ?? entry;
  });

async function batchBack(
  ctx: QueryCtx,
  batch: Doc<"passengerImportOperationBatches">
): Promise<RowBack | null> {
  const { _id, batchId, introducedPassports } = batch;
  const kept = await oldValue(ctx, "batches", _id);
  if (!kept) {
    return isKeyed(batchId) ? { note: "importsNotKnownBefore" } : null;
  }
  return {
    // The old code does not know the id of an import made since, but reads its numbers.
    note: isKeyed(kept.before.batchId) ? "importsNotKnownBefore" : undefined,
    write: async (write) => {
      await write.db.patch("passengerImportOperationBatches", _id, {
        batchId: kept.before.batchId,
        introducedPassports: introducedPassports && introducedBack(introducedPassports, kept),
      });
      await write.db.delete("personalHashKept", kept.id);
    },
  };
}

async function importBack(
  ctx: QueryCtx,
  { _id, sourceDigest }: Doc<"passengerImportOperations">
): Promise<RowBack | null> {
  const kept = await oldValue(ctx, "imports", _id);
  if (!kept) {
    return isKeyed(sourceDigest) ? { note: "importsNotKnownBefore" } : null;
  }
  return {
    write: async (write) => {
      await write.db.patch("passengerImportOperations", _id, kept.before);
      await write.db.delete("personalHashKept", kept.id);
    },
  };
}

async function guestBack(
  ctx: QueryCtx,
  { _id, importKey }: Doc<"travellers">
): Promise<RowBack | null> {
  const kept = await oldValue(ctx, "guests", _id);
  const isKept = kept?.after.importKey === importKey;
  const note = isKeyed(importKey) && !isKept ? "valuesNotMadeAnew" : undefined;
  if (!kept) {
    return note ? { note } : null;
  }
  return {
    note,
    write: async (write) => {
      if (isKept) {
        await write.db.patch("travellers", _id, { importKey: kept.before.importKey });
      }
      await write.db.delete("personalHashKept", kept.id);
    },
  };
}

async function valuesBack(
  ctx: QueryCtx,
  { _id, importedValues }: Doc<"travellers">
): Promise<RowBack | null> {
  const kept = await oldValue(ctx, "importedValues", _id);
  const isKept = isSame(kept?.after.importedValues, importedValues);
  const hasKeyed = Object.values(importedValues ?? {}).some(isKeyed);
  const note = hasKeyed && !isKept ? "valuesLeftOut" : undefined;
  if (!kept) {
    return note ? { note } : null;
  }
  return {
    note,
    write: async (write) => {
      if (isKept) {
        await write.db.patch("travellers", _id, { importedValues: kept.before.importedValues });
      }
      await write.db.delete("personalHashKept", kept.id);
    },
  };
}

const TABLES = {
  batches: "passengerImportOperationBatches",
  guests: "travellers",
  importedValues: "travellers",
  imports: "passengerImportOperations",
  passports: "passportDetails",
  receipts: "crmImportBatches",
} as const satisfies Record<KeptStage, TableNames>;
/** Whether the row is still there that something was kept of. */
async function hasRow(ctx: QueryCtx, stage: RebuildStage, rowId: string) {
  const table = stage === "kept" ? null : TABLES[stage];
  const id = table && ctx.db.normalizeId(table, rowId);
  return Boolean(table && id && (await ctx.db.get(table, id)));
}
const START: RebuildPlace = { cursor: null, stage: "passports" };
type Plan = Awaited<ReturnType<typeof planRows>>;
interface StagePlan {
  following: RebuildStage | null;
  most: number;
  plan: (ctx: QueryCtx, options: PageOptions) => Promise<Plan>;
}
const STAGES = {
  batches: {
    following: "imports",
    most: 10,
    plan: async (ctx, options) =>
      await planRows(
        await ctx.db.query("passengerImportOperationBatches").paginate(options),
        (row) => batchBack(ctx, row)
      ),
  },
  guests: {
    following: "importedValues",
    most: 50,
    plan: async (ctx, options) =>
      await planRows(await ctx.db.query("travellers").paginate(options), (row) =>
        guestBack(ctx, row)
      ),
  },
  importedValues: {
    following: "kept",
    most: 25,
    plan: async (ctx, options) =>
      await planRows(await ctx.db.query("travellers").paginate(options), (row) =>
        valuesBack(ctx, row)
      ),
  },
  imports: {
    following: "guests",
    most: 50,
    plan: async (ctx, options) =>
      await planRows(await ctx.db.query("passengerImportOperations").paginate(options), (row) =>
        importBack(ctx, row)
      ),
  },
  // Every row that is there has used what was kept of it, so the rest is of rows that are gone.
  kept: {
    following: null,
    most: 200,
    plan: async (ctx, options) =>
      await planRows(
        await ctx.db.query("personalHashKept").paginate(options),
        async ({ _id, rowId, stage }) =>
          (await hasRow(ctx, stage, rowId))
            ? null
            : { write: (write) => write.db.delete("personalHashKept", _id) }
      ),
  },
  passports: {
    following: "receipts",
    most: 50,
    plan: async (ctx, options) =>
      await planRows(await ctx.db.query("passportDetails").paginate(options), (row) =>
        passportBack(ctx, row)
      ),
  },
  receipts: {
    following: "batches",
    most: 20,
    plan: async (ctx, options) =>
      await planRows(await ctx.db.query("crmImportBatches").paginate(options), (row) =>
        receiptBack(ctx, row)
      ),
  },
} satisfies Record<RebuildStage, StagePlan>;

async function planPage(ctx: QueryCtx, { cursor, stage }: RebuildPlace, limit: number | undefined) {
  const { following, most, plan } = STAGES[stage];
  const page = await plan(ctx, { cursor, numItems: boundedMigrationLimit(limit, most) });
  const after: RebuildPlace | null = following && { cursor: null, stage: following };
  return { ...page, next: page.isDone ? after : { cursor: page.nextCursor, stage } };
}

const FORGOTTEN_MESSAGE =
  "The old values were deleted with forgetOldValues, so there is no way back from the rebuild any more.";
/**
 * Imports stay refused after the last page until the old code is there, which knows no such mark.
 * What this code saved in between would not be in the old form.
 */
const UNTIL_OLD_CODE_MS = 30 * 60_000;

const manualArgs = { limit: v.optional(v.number()), secret: v.string() };
const nextValidator = v.union(rebuildPlaceValidator, v.null());

/**
 * With Operations live nothing can use the values of before: Convex refuses the code from before the
 * extras, because the data holds fields it does not know. Only the tests of these steps switch it off.
 */
export const operationsData = { isInUse: true };
const OPERATIONS_LIVE =
  "Nothing was changed. Operations is live, so the code from before the keyed hashes cannot be deployed any more: go back with the way back branch of Operations.";

async function assertWayBack(ctx: QueryCtx) {
  if (operationsData.isInUse) {
    throw new ConvexError(OPERATIONS_LIVE);
  }
  if (await isForgotten(ctx)) {
    throw new ConvexError(FORGOTTEN_MESSAGE);
  }
}

/** One page of the way back. It goes on where the last one stopped, until `next` is null. */
export const goBack = internalMutation({
  args: manualArgs,
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    await assertWayBack(ctx);
    const at = (await rebuildPlace(ctx, true)) ?? START;
    const importsRunning = await pauseTravellerImports(ctx, at, { isWayBack: true });
    if (importsRunning > 0) {
      return { changed: 0, importsRunning, next: at, notes: NO_NOTES };
    }
    const { next, notes, writes } = await planPage(ctx, at, args.limit);
    await Promise.all(writes.map((write) => write(ctx)));
    await pauseTravellerImports(ctx, next ?? undefined, {
      isWayBack: true,
      milliseconds: next ? undefined : UNTIL_OLD_CODE_MS,
    });
    return { changed: writes.length, importsRunning, next, notes };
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
  wouldChange: v.number(),
});
/** One page of the dry run, in a query, which cannot write. */
export const previewBack = internalQuery({
  args: { ...manualArgs, at: rebuildPlaceValidator },
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    await assertWayBack(ctx);
    const { next, notes, writes } = await planPage(ctx, args.at, args.limit);
    return { next, notes, wouldChange: writes.length };
  },
  returns: previewValidator,
});

interface PageArgs {
  limit?: number;
  secret: string;
}
const goBackRef = makeFunctionReference<
  "mutation",
  { limit?: number; secret: string },
  { changed: number; importsRunning: number; next: RebuildPlace | null; notes: Notes }
>("crm/personalHashWayBack:goBack");
const previewBackRef = makeFunctionReference<
  "query",
  { at: RebuildPlace; limit?: number; secret: string },
  Infer<typeof previewValidator>
>("crm/personalHashWayBack:previewBack");

const NO_COUNTS = {
  batches: 0,
  guests: 0,
  importedValues: 0,
  imports: 0,
  kept: 0,
  passports: 0,
  receipts: 0,
} satisfies Record<RebuildStage, number>;
const dryRunFields = {
  notes: notesValidator,
  wouldChange: v.object({
    batches: v.number(),
    guests: v.number(),
    importedValues: v.number(),
    imports: v.number(),
    /** Old values of rows that are gone, which it would delete. */
    kept: v.number(),
    passports: v.number(),
    receipts: v.number(),
  }),
};
async function countBack(ctx: ActionCtx, args: PageArgs) {
  const wouldChange = { ...NO_COUNTS };
  let notes = NO_NOTES;
  let at: RebuildPlace | null = START;
  while (at) {
    const { stage }: RebuildPlace = at;
    // biome-ignore lint/performance/noAwaitInLoops: each page goes on where the last one stopped.
    const page: Infer<typeof previewValidator> = await ctx.runQuery(previewBackRef, {
      ...args,
      at,
    });
    wouldChange[stage] += page.wouldChange;
    notes = addNotes(notes, page.notes);
    at = page.next;
  }
  return { notes, wouldChange };
}

/** How many rows of each kind the way back would change. Counts only, never a value. */
export const goBackDryRun = internalAction({
  args: manualArgs,
  handler: async (ctx, args) => await countBack(ctx, args),
  returns: v.object(dryRunFields),
});

/**
 * The whole way back in one command, with the dry run after it. It is done when `isDone` is true and
 * every count in `left.wouldChange` is 0; otherwise run it again. Put the old Convex code back within
 * half an hour: until then imports are refused. To stay with this code after all, run the rebuild.
 */
export const goBackAll = internalAction({
  args: manualArgs,
  handler: async (ctx, args) => {
    const run = await runPages(() => ctx.runMutation(goBackRef, args), addNotes, NO_NOTES);
    return { ...run, left: await countBack(ctx, args) };
  },
  returns: v.object({
    changed: v.number(),
    isDone: v.boolean(),
    left: v.object(dryRunFields),
    notes: notesValidator,
    seconds: v.number(),
    secondsWaited: v.number(),
  }),
});

const FORGET_PAGE = 500;
/** One page of the old values, for good. */
export const forgetPage = internalMutation({
  args: { secret: v.string() },
  handler: async (ctx, { secret }) => {
    assertMigrationSecret(secret);
    const kept = await ctx.db.query("personalHashKept").take(FORGET_PAGE);
    await Promise.all(kept.map(({ _id }) => ctx.db.delete("personalHashKept", _id)));
    if (!(await isForgotten(ctx))) {
      await ctx.db.insert("travellerImportMarks", { kind: "forgotten", until: 0 });
    }
    return { deleted: kept.length };
  },
  returns: v.object({ deleted: v.number() }),
});
const forgetPageRef = makeFunctionReference<"mutation", { secret: string }, { deleted: number }>(
  "crm/personalHashWayBack:forgetPage"
);

/**
 * Deletes every old value that the rebuild kept. From then on there is no way back. Nothing runs this
 * by itself: only somebody whom the owner told to.
 */
export const forgetOldValues = internalAction({
  args: { secret: v.string() },
  handler: async (ctx, args) => {
    let deleted = 0;
    let page = FORGET_PAGE;
    while (page === FORGET_PAGE) {
      // biome-ignore lint/performance/noAwaitInLoops: one page after the other, until one is not full.
      ({ deleted: page } = await ctx.runMutation(forgetPageRef, args));
      deleted += page;
    }
    return { deleted };
  },
  returns: v.object({ deleted: v.number() }),
});
