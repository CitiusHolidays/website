import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import { resolveOperationalControl } from "./lib/operationalControls";
import { lookAt } from "./paymentReviewProblems";
import { cursorValidator, JOB_LISTS, placeIn, progressOf, walk } from "./paymentReviewWalk";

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
const LOOK_AT = 50;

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

/** One step: the next records of the first list that is not done. Goes on by itself until all are. */
export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    if (!(await resolveOperationalControl(ctx, PAYMENT_REVIEW_CONTROL, { at: now })).enabled) {
      return null;
    }
    const progress = await progressOf(ctx);
    const lists = { ...progress?.lists };
    let more = false;
    for (const { name, read } of JOB_LISTS) {
      const range = { after: placeIn(lists, name), limit: LOOK_AT, until: now - BEHIND };
      // biome-ignore lint/performance/noAwaitInLoops: one step takes the first list that has something, to stay small.
      const items = await read(ctx, range);
      const last = items[items.length - 1];
      if (last) {
        await noteFinds(
          ctx,
          items.map(({ source }) => source),
          now
        );
        lists[name] = { at: last.at, created: last.created };
        more = true;
        break;
      }
    }
    more = more || (await dropSettled(ctx, now));
    if (progress) {
      await ctx.db.patch("paymentReviewProgress", progress._id, { lists, ranAt: now });
    } else {
      await ctx.db.insert("paymentReviewProgress", { lists, ranAt: now });
    }
    if (more) {
      await ctx.scheduler.runAfter(0, internal.crm.paymentReviewJob.run, {});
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
