import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { scheduleCrmMetricSync } from "./financeMetricSync";

const CONFIRMATION = "recount the issued seats";
// Each PNR reads all of its tickets, so a page stays small.
const PNR_PAGE_SIZE = 10;

const pageArgs = { cursor: v.union(v.string(), v.null()) };
const countFields = {
  /** Every PNR looked at. */
  pnrs: v.number(),
  /** Issued tickets that the stored seats miss, over all PNRs. */
  seatsTooFew: v.number(),
  /** Issued seats stored beyond the Issued tickets there are, over all PNRs. */
  seatsTooMany: v.number(),
  /** PNRs whose stored issued seats are not their number of Issued tickets. */
  wrongPnrs: v.number(),
};
const countsValidator = v.object(countFields);
const pageValidator = v.object({
  ...countFields,
  continueCursor: v.string(),
  isDone: v.boolean(),
});
type Counts = Infer<typeof countsValidator>;
type Page = Infer<typeof pageValidator>;

async function recountPage(ctx: QueryCtx, cursor: string | null) {
  const page = await ctx.db.query("pnrs").paginate({ cursor, numItems: PNR_PAGE_SIZE });
  const counted = await Promise.all(
    page.page.map(async (pnr) => {
      const tickets = await ctx.db
        .query("tickets")
        .withIndex("by_pnrId", (q) => q.eq("pnrId", pnr._id))
        .collect();
      const issued = tickets.filter(({ ticketStatus }) => ticketStatus === "Issued").length;
      return { issued, pnrId: pnr._id, tooMany: pnr.issuedSeats - issued };
    })
  );
  const wrong = counted.filter(({ tooMany }) => tooMany !== 0);
  return {
    counts: {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      pnrs: page.page.length,
      seatsTooFew: wrong.reduce((sum, { tooMany }) => sum + Math.max(-tooMany, 0), 0),
      seatsTooMany: wrong.reduce((sum, { tooMany }) => sum + Math.max(tooMany, 0), 0),
      wrongPnrs: wrong.length,
    },
    wrong,
  };
}

export const countPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { cursor }) => (await recountPage(ctx, cursor)).counts,
  returns: pageValidator,
});

export const repairPage = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor }) => {
    const { counts, wrong } = await recountPage(ctx, cursor);
    await Promise.all(
      wrong.map(async ({ issued, pnrId }) => {
        await ctx.db.patch("pnrs", pnrId, { issuedSeats: issued });
        await scheduleCrmMetricSync(ctx, "pnrs", String(pnrId));
      })
    );
    return counts;
  },
  returns: pageValidator,
});

async function everyPage(
  run: (cursor: string | null) => Promise<Page>,
  cursor: string | null = null,
  soFar: Counts = { pnrs: 0, seatsTooFew: 0, seatsTooMany: 0, wrongPnrs: 0 }
): Promise<Counts> {
  const page = await run(cursor);
  const total = {
    pnrs: soFar.pnrs + page.pnrs,
    seatsTooFew: soFar.seatsTooFew + page.seatsTooFew,
    seatsTooMany: soFar.seatsTooMany + page.seatsTooMany,
    wrongPnrs: soFar.wrongPnrs + page.wrongPnrs,
  };
  return page.isDone ? total : await everyPage(run, page.continueCursor, total);
}

const countAll = (ctx: ActionCtx) =>
  everyPage((cursor) => ctx.runQuery(internal.crm.pnrSeatRecount.countPage, { cursor }));

/** The dry run: it only reads, and answers with numbers only. */
export const countWrongSeats = internalAction({
  args: {},
  handler: async (ctx): Promise<Counts> => await countAll(ctx),
  returns: countsValidator,
});

/**
 * Sets the issued seats of every PNR to its number of Issued tickets. Until December 2026 deleting a
 * ticket or its traveller left the seat counted. Total seats stay as they are, and running it again
 * finds nothing more to do.
 *
 * Only the owner may order it on Production: docs/migrations/pnr-issued-seat-recount.md says how.
 */
export const repairWrongSeats = internalAction({
  args: { confirm: v.optional(v.string()) },
  handler: async (ctx, { confirm }): Promise<{ after: Counts; before: Counts }> => {
    if (confirm !== CONFIRMATION) {
      throw new ConvexError(
        `Nothing was changed. This rewrites the issued seats of every PNR that does not match its tickets. To run it, pass {"confirm": "${CONFIRMATION}"}`
      );
    }
    const before = await everyPage((cursor) =>
      ctx.runMutation(internal.crm.pnrSeatRecount.repairPage, { cursor })
    );
    return { after: await countAll(ctx), before };
  },
  returns: v.object({ after: countsValidator, before: countsValidator }),
});
