import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import { resolveOperationalControl } from "./lib/operationalControls";
import { lookAt } from "./paymentReviewProblems";
import {
  cursorValidator,
  JOB_LISTS,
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

/** The switch of Payment review. While it is off nothing runs and nothing is noted. */
export const PAYMENT_REVIEW_CONTROL = "payments.payment_review";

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

async function noteFinds(ctx: MutationCtx, sources: string[], now: number) {
  await Promise.all(
    [...new Set(sources)].map(async (source) => {
      const { mayReturn, problems } = await lookAt(ctx, source, now);
      if (!(mayReturn || problems.length > 0)) {
        return;
      }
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
  await Promise.all(
    old.map(async ({ _id, source }) => {
      const { mayReturn, problems } = await lookAt(ctx, source, now);
      if (mayReturn || problems.length > 0) {
        await ctx.db.patch("paymentReviewFinds", _id, { lookedAt: now });
      } else {
        await ctx.db.delete("paymentReviewFinds", _id);
      }
    })
  );
  return old.length === LOOK_AT;
}

/** Looks at the next records of the first list that has any, and says whether there were some. */
async function nextStep(ctx: MutationCtx, lists: Record<string, Place>, now: number) {
  for (const { name, read } of JOB_LISTS) {
    const range = { after: placeIn(lists, name), limit: LOOK_AT, until: now - BEHIND };
    // biome-ignore lint/performance/noAwaitInLoops: one step takes the first list that has something, to stay small.
    const items = await read(ctx, range);
    const [last] = items.slice(-1);
    if (last) {
      const sources = items.map(({ source }) => source);
      await noteFinds(ctx, sources, now);
      lists[name] = { at: last.at, created: last.created };
      return true;
    }
  }
  return false;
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
