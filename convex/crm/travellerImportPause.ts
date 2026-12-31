import { makeFunctionReference } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { internalMutation } from "../_generated/server";
import type { RebuildPlace } from "../lib/travellerImportMarks";

/**
 * Keeps traveller imports and the rebuild of `personalHashRebuild` apart: where both save one row,
 * the import would lose it. Each leaves a mark while it runs. The rebuild's mark refuses imports,
 * and the rebuild waits for the ones that run. A mark ends by itself, so nothing that stopped half
 * way holds up the other for good.
 */

const MINUTE_MS = 60_000;
/** Every step of the rebuild starts these minutes again. */
const REBUILD_MARK_MS = 2 * MINUTE_MS;
/** For each batch of a request; a request ends within the ten minutes that an action may take. */
const IMPORT_MARK_MS = 2 * MINUTE_MS;
const LONGEST_REQUEST_MS = 10 * MINUTE_MS;

export const IMPORT_PAUSED_MESSAGE =
  "Traveller records are being updated. Try again in a minute. Nothing was saved.";
export const IMPORT_PAUSED_PART_WAY_MESSAGE =
  "Traveller records are being updated. The first rows of this sheet are saved. Import the same sheet again in a minute to save the rest.";
/** How often, and how long, an import that has saved rows waits for the rebuild to end. */
const PAUSE_POLL_MS = 1000;
const PAUSE_POLLS = 60;

const marksOf = (ctx: MutationCtx, kind: "import" | "rebuild") =>
  ctx.db.query("travellerImportMarks").withIndex("by_kind", (q) => q.eq("kind", kind));

/** Marks an import as running. Null while the rebuild runs. */
export const startTravellerImport = internalMutation({
  args: { batches: v.number() },
  handler: async (ctx, { batches }) => {
    const now = Date.now();
    const rebuild = await marksOf(ctx, "rebuild").first();
    if (rebuild && rebuild.until > now) {
      return null;
    }
    const until = now + Math.min(batches * IMPORT_MARK_MS, LONGEST_REQUEST_MS);
    return await ctx.db.insert("travellerImportMarks", { kind: "import", until });
  },
  returns: v.union(v.id("travellerImportMarks"), v.null()),
});

export const endTravellerImport = internalMutation({
  args: { markId: v.id("travellerImportMarks") },
  handler: async (ctx, { markId }) => {
    if (await ctx.db.get("travellerImportMarks", markId)) {
      await ctx.db.delete("travellerImportMarks", markId);
    }
    return null;
  },
  returns: v.null(),
});

const startTravellerImportRef = makeFunctionReference<
  "mutation",
  { batches: number },
  Id<"travellerImportMarks"> | null
>("crm/travellerImportPause:startTravellerImport");
const endTravellerImportRef = makeFunctionReference<
  "mutation",
  { markId: Id<"travellerImportMarks"> },
  null
>("crm/travellerImportPause:endTravellerImport");

const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/**
 * Runs one request of an import, unless the rebuild runs: then it is refused before anything is
 * saved. A request that follows others of its sheet waits instead, so its upload just goes on.
 */
export async function runTravellerImport<Result>(
  ctx: ActionCtx,
  { batches, hasSavedRows }: { batches: number; hasSavedRows: boolean },
  run: () => Promise<Result>
): Promise<Result> {
  let markId = await ctx.runMutation(startTravellerImportRef, { batches });
  for (let polls = 0; hasSavedRows && !markId && polls < PAUSE_POLLS; polls += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each look waits for the one before.
    await pause(PAUSE_POLL_MS);
    markId = await ctx.runMutation(startTravellerImportRef, { batches });
  }
  if (!markId) {
    throw new ConvexError(hasSavedRows ? IMPORT_PAUSED_PART_WAY_MESSAGE : IMPORT_PAUSED_MESSAGE);
  }
  try {
    return await run();
  } finally {
    // Its mark ends by itself when this fails, and the rows are saved either way.
    await ctx.runMutation(endTravellerImportRef, { markId }).catch(() => null);
  }
}

/** Where a rebuild, or a way back, that stopped goes on. The two never go on from each other. */
export async function rebuildPlace(ctx: MutationCtx, isWayBack = false) {
  const mark = await marksOf(ctx, "rebuild").first();
  return mark?.next && Boolean(mark.isWayBack) === isWayBack ? mark.next : null;
}

/** Refuses imports from here on, and says how many still run. */
export async function pauseTravellerImports(
  ctx: MutationCtx,
  next: RebuildPlace | undefined,
  { isWayBack = false, milliseconds = REBUILD_MARK_MS } = {}
) {
  const now = Date.now();
  const [mark, imports] = await Promise.all([
    marksOf(ctx, "rebuild").first(),
    marksOf(ctx, "import").collect(),
  ]);
  const until = now + milliseconds;
  await Promise.all([
    mark
      ? ctx.db.patch("travellerImportMarks", mark._id, { isWayBack, next, until })
      : ctx.db.insert("travellerImportMarks", { isWayBack, kind: "rebuild", next, until }),
    ...imports
      .filter((running) => running.until <= now)
      .map(({ _id }) => ctx.db.delete("travellerImportMarks", _id)),
  ]);
  return imports.filter((running) => running.until > now).length;
}

/** Lets imports run again, once the rebuild is done. */
export async function resumeTravellerImports(ctx: MutationCtx) {
  const marks = await marksOf(ctx, "rebuild").collect();
  await Promise.all(marks.map(({ _id }) => ctx.db.delete("travellerImportMarks", _id)));
}
