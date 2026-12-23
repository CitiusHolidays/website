import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { loadEventSummary } from "./notificationEmailLedger";
import { dropLateJob, waitedTooLong } from "./notificationEmailOutbox";

const CONFIRMATION = "drop the old emails";
const EMAIL_PAGE_SIZE = 50;
const SUMMARY_PAGE_SIZE = 50;

const pageArgs = { cursor: v.union(v.string(), v.null()) };
const emailPageValidator = v.object({
  continueCursor: v.string(),
  freshWaiting: v.number(),
  isDone: v.boolean(),
  oldWaiting: v.number(),
});
const summaryPageValidator = v.object({
  continueCursor: v.string(),
  doubledEvents: v.number(),
  isDone: v.boolean(),
});
const countsValidator = v.object({
  /** Events whose counts are held in more than one summary row. */
  doubledEvents: v.number(),
  /** Waiting, and still allowed to leave. */
  freshWaiting: v.number(),
  /** Never tried and a day old or older: these are dropped, not sent. */
  oldWaiting: v.number(),
});
type EmailPage = Infer<typeof emailPageValidator>;
type SummaryPage = Infer<typeof summaryPageValidator>;
type Counts = Infer<typeof countsValidator>;

async function emailPage(ctx: QueryCtx, cursor: string | null) {
  const page = await ctx.db
    .query("notificationEmailOutbox")
    .paginate({ cursor, numItems: EMAIL_PAGE_SIZE });
  const now = Date.now();
  const waiting = page.page.filter((job) => job.status === "pending" || job.status === "sending");
  const old = waiting.filter((job) => waitedTooLong(job, now));
  return {
    counts: {
      continueCursor: page.continueCursor,
      freshWaiting: waiting.length - old.length,
      isDone: page.isDone,
      oldWaiting: old.length,
    },
    old,
  };
}

/** Each doubled event is reported once, by the page that holds its first row. */
async function summaryPage(ctx: QueryCtx, cursor: string | null) {
  const page = await ctx.db
    .query("notificationEmailEventSummaries")
    .withIndex("by_eventId")
    .paginate({ cursor, numItems: SUMMARY_PAGE_SIZE });
  const isDoubled = async (summary: Doc<"notificationEmailEventSummaries">) => {
    const [first, second] = await ctx.db
      .query("notificationEmailEventSummaries")
      .withIndex("by_eventId", (q) => q.eq("eventId", summary.eventId))
      .take(2);
    return second !== undefined && first?._id === summary._id;
  };
  const doubled = await Promise.all(page.page.map(isDoubled));
  const eventIds = page.page.filter((_, index) => doubled[index]).map((summary) => summary.eventId);
  return {
    counts: {
      continueCursor: page.continueCursor,
      doubledEvents: eventIds.length,
      isDone: page.isDone,
    },
    eventIds,
  };
}

export const countEmailPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { cursor }) => (await emailPage(ctx, cursor)).counts,
  returns: emailPageValidator,
});

export const countSummaryPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { cursor }) => (await summaryPage(ctx, cursor)).counts,
  returns: summaryPageValidator,
});

export const dropEmailPage = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor }) => {
    const { counts, old } = await emailPage(ctx, cursor);
    for (const job of old) {
      // biome-ignore lint/performance/noAwaitInLoops: emails of one event share a summary
      await dropLateJob(ctx, job);
    }
    return counts;
  },
  returns: emailPageValidator,
});

export const joinSummaryPage = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor }) => {
    const { counts, eventIds } = await summaryPage(ctx, cursor);
    await Promise.all(eventIds.map((eventId) => loadEventSummary(ctx, eventId)));
    return counts;
  },
  returns: summaryPageValidator,
});

async function everyPage<T extends { continueCursor: string; isDone: boolean }>(
  run: (cursor: string | null) => Promise<T>
) {
  const pages: T[] = [];
  let cursor: string | null = null;
  let isDone = false;
  while (!isDone) {
    // biome-ignore lint/performance/noAwaitInLoops: the next page starts where this one ended
    const page: T = await run(cursor);
    pages.push(page);
    cursor = page.continueCursor;
    ({ isDone } = page);
  }
  return pages;
}

async function countAll(ctx: ActionCtx): Promise<Counts> {
  const [emails, summaries] = await Promise.all([
    everyPage<EmailPage>((cursor) =>
      ctx.runQuery(internal.crm.notificationEmailRepair.countEmailPage, { cursor })
    ),
    everyPage<SummaryPage>((cursor) =>
      ctx.runQuery(internal.crm.notificationEmailRepair.countSummaryPage, { cursor })
    ),
  ]);
  return {
    doubledEvents: summaries.reduce((sum, page) => sum + page.doubledEvents, 0),
    freshWaiting: emails.reduce((sum, page) => sum + page.freshWaiting, 0),
    oldWaiting: emails.reduce((sum, page) => sum + page.oldWaiting, 0),
  };
}

/** Only reads. Numbers only: no address, title or record leaves the deployment. */
export const countStuckEmails = internalAction({
  args: {},
  handler: async (ctx): Promise<Counts> => await countAll(ctx),
  returns: countsValidator,
});

/**
 * Clears what main left behind until December 2026, when every email to two or more people got stuck:
 * drops emails that waited a day or more, and joins doubled summaries. It sends nothing, and leaves
 * fresh emails to leave by themselves. Running it again finds nothing more to do.
 *
 * Only the owner may order it on Production: RELEASE.md says when.
 */
export const repairStuckEmails = internalAction({
  args: { confirm: v.optional(v.string()) },
  handler: async (ctx, { confirm }): Promise<{ after: Counts; before: Counts }> => {
    if (confirm !== CONFIRMATION) {
      throw new ConvexError(
        `Nothing was changed. This drops every email that has waited a day or more, so it is never sent. To run it, pass {"confirm": "${CONFIRMATION}"}`
      );
    }
    const before = await countAll(ctx);
    await everyPage<EmailPage>((cursor) =>
      ctx.runMutation(internal.crm.notificationEmailRepair.dropEmailPage, { cursor })
    );
    await everyPage<SummaryPage>((cursor) =>
      ctx.runMutation(internal.crm.notificationEmailRepair.joinSummaryPage, { cursor })
    );
    return { after: await countAll(ctx), before };
  },
  returns: v.object({ after: countsValidator, before: countsValidator }),
});
