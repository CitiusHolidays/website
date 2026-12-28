import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  MONEY_LINK_STATUSES,
  OPEN_LINK_STATUSES,
  type PaymentLinkStatus,
} from "./lib/paymentLinkMoney";

/**
 * An invoice, or the Job Card it would go with, stays while a customer may still pay one of its
 * links and once a payment is recorded: money must always have an invoice to land on.
 */
async function assertNoLinkMoney(
  what: "invoice" | "Job Card",
  hasLink: (status: PaymentLinkStatus) => Promise<boolean>
) {
  const [open, paid] = await Promise.all(
    [OPEN_LINK_STATUSES, MONEY_LINK_STATUSES].map(async (statuses) =>
      (await Promise.all(statuses.map(hasLink))).includes(true)
    )
  );
  if (paid) {
    throw new ConvexError(
      `This ${what} has a payment made by payment link, so it cannot be deleted`
    );
  }
  if (open) {
    throw new ConvexError(
      `This ${what} has an open payment link. Cancel the link first, then delete the ${what}`
    );
  }
}

export async function assertInvoiceHasNoLinkMoney(ctx: QueryCtx, invoiceId: Id<"invoices">) {
  await assertNoLinkMoney("invoice", async (status) => {
    const link = await ctx.db
      .query("paymentLinks")
      .withIndex("by_invoiceId_and_status", (q) =>
        q.eq("invoiceId", invoiceId).eq("status", status)
      )
      .first();
    return link !== null;
  });
}

export async function assertJobCardHasNoLinkMoney(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  await assertNoLinkMoney("Job Card", async (status) => {
    const link = await ctx.db
      .query("paymentLinks")
      .withIndex("by_jobCardId_and_status", (q) =>
        q.eq("jobCardId", jobCardId).eq("status", status)
      )
      .first();
    return link !== null;
  });
}
