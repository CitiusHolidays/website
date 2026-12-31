import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import { resolveOperationalControl } from "./lib/operationalControls";
import { type Look, lookInOrder, type Source, startLooking } from "./paymentReviewProblems";
import {
  cursorValidator,
  JOB_LISTS,
  PAYMENT_REVIEW_CONTROL,
  type Place,
  placeIn,
  progressOf,
  walk,
} from "./paymentReviewWalk";

/**
 * Every ten minutes, notes where Payment review has something to check, so that the page need not
 * read the good payments again. The first runs go through all older payments. It writes only its own
 * two tables: it changes no payment, booking or invoice, and sends nothing.
 */

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/**
 * A record gets its time when its write starts, and can be seen a little later. The job stays this
 * far behind, so nothing appears before a place it has passed. The page reads the rest itself.
 */
const BEHIND = 10 * MINUTE;
/** Records in one step. */
const LOOK_AT = 100;
const STOPPED_AFTER = 2 * MINUTE;

async function noteFinds(ctx: MutationCtx, looks: Look[], now: number) {
  await Promise.all(
    [...new Set(looks.flatMap(({ at }) => at))].map(async (source) => {
      const known = await ctx.db
        .query("paymentReviewFinds")
        .withIndex("by_source", (q) => q.eq("source", source))
        .first();
      if (!known) {
        await ctx.db.insert("paymentReviewFinds", { lookedAt: now, source });
      }
    })
  );
}

/** Once a day each find is looked at again, and goes when nothing is wrong there any more. */
async function dropSettled(ctx: MutationCtx, now: number) {
  const old = await ctx.db
    .query("paymentReviewFinds")
    .withIndex("by_lookedAt", (q) => q.lt("lookedAt", now - DAY))
    .take(LOOK_AT);
  const { looks } = await lookInOrder(
    ctx,
    startLooking(ctx, now),
    // SAFETY: only this job writes finds, and it writes sources.
    old.map(({ source }) => source as Source)
  );
  await noteFinds(ctx, looks, now);
  await Promise.all(
    looks.map(({ at }, index) => {
      const { _id, source } = old[index];
      return at.some((one) => one === source)
        ? ctx.db.patch("paymentReviewFinds", _id, { lookedAt: now })
        : ctx.db.delete("paymentReviewFinds", _id);
    })
  );
  return old.length === LOOK_AT || looks.length < old.length;
}

/**
 * Looks at the next records of the first list that has any, and says whether there were some. One
 * step takes one list, and as many of its records as one step can read.
 */
async function nextStep(
  ctx: MutationCtx,
  lists: Record<string, Place>,
  now: number,
  index = 0
): Promise<boolean> {
  if (index >= JOB_LISTS.length) {
    return false;
  }
  const { name, read } = JOB_LISTS[index];
  const range = { after: placeIn(lists, name), limit: LOOK_AT, until: now - BEHIND };
  const items = await read(ctx, range);
  if (items.length === 0) {
    return await nextStep(ctx, lists, now, index + 1);
  }
  const sources = items.map(({ source }) => source);
  const { looks } = await lookInOrder(ctx, startLooking(ctx, now), sources);
  await noteFinds(ctx, looks, now);
  const [last] = items.slice(0, looks.length).slice(-1);
  if (last) {
    lists[name] = { at: last.at, created: last.created };
  }
  return true;
}

async function keepProgress(
  ctx: MutationCtx,
  progress: Omit<Doc<"paymentReviewProgress">, "_creationTime" | "_id">
) {
  const known = await progressOf(ctx, progress.key);
  await (known
    ? ctx.db.replace("paymentReviewProgress", known._id, progress)
    : ctx.db.insert("paymentReviewProgress", progress));
}

/** One step of the job. It goes on by itself until everything was looked at. */
export const run = internalMutation({
  args: { goesOn: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    if (!(await resolveOperationalControl(ctx, PAYMENT_REVIEW_CONTROL, { at: now })).enabled) {
      return null;
    }
    const progress = await progressOf(ctx, "job");
    // The run before is still going on. One that has stopped for this long has failed.
    if (!args.goesOn && progress?.goesOn && now - progress.ranAt < STOPPED_AFTER) {
      return null;
    }
    const lists = { ...progress?.lists };
    const goesOn = (await nextStep(ctx, lists, now)) || (await dropSettled(ctx, now));
    await keepProgress(ctx, { goesOn, key: "job", lists, ranAt: now });
    const shown = await progressOf(ctx, "page");
    if (!(goesOn && shown) || now - shown.ranAt >= MINUTE) {
      await keepProgress(ctx, { goesOn, key: "page", lists, ranAt: now });
    }
    if (goesOn) {
      await ctx.scheduler.runAfter(0, internal.crm.paymentReviewJob.run, { goesOn });
    }
    return null;
  },
  returns: v.null(),
});

/**
 * What the page would show, counted by kind, one page at a time from the oldest record. It works
 * while Payment review is off and writes nothing. Pass `next` back as `cursor` until it is null.
 */
export const dryRun = internalQuery({
  args: { cursor: v.union(v.null(), cursorValidator) },
  handler: async (ctx, { cursor }) => {
    const { looked, next, problems } = await walk(ctx, {
      cursor,
      fromStart: true,
      now: Date.now(),
    });
    const kinds: Record<string, number> = {};
    for (const { kind } of problems) {
      kinds[kind] = (kinds[kind] ?? 0) + 1;
    }
    return { kinds, looked, next };
  },
  returns: v.object({
    kinds: v.record(v.string(), v.number()),
    looked: v.number(),
    next: v.union(v.null(), cursorValidator),
  }),
});
