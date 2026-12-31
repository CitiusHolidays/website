import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  MONEY_LINK_STATUSES,
  OPEN_LINK_STATUSES,
  type PaymentLinkStatus,
  paymentLinkStatusValidator,
} from "./lib/paymentLinkMoney";

const ALL_STATUSES = paymentLinkStatusValidator.members.map(({ value }) => value);

/**
 * An invoice, or the Job Card it would go with, stays while a customer may still pay one of its
 * links and once a payment is recorded: money must always have an invoice to land on. Money in
 * another currency is on no invoice, and holds it only until it went back.
 */
async function assertNoLinkMoney(
  what: "invoice" | "Job Card",
  linksWith: (status: PaymentLinkStatus) => Promise<Doc<"paymentLinks">[]>
) {
  const links = (await Promise.all(ALL_STATUSES.map(linksWith))).flat();
  const isOneOf = (statuses: readonly PaymentLinkStatus[]) => (link: Doc<"paymentLinks">) =>
    statuses.includes(link.status);
  if (links.some(isOneOf(MONEY_LINK_STATUSES))) {
    throw new ConvexError(
      `This ${what} has a payment made by payment link, so it cannot be deleted`
    );
  }
  if (links.some(({ paidInOtherCurrency }) => (paidInOtherCurrency?.leftMinor ?? 0) > 0)) {
    throw new ConvexError(
      `A payment link of this ${what} was paid in another currency, and that money has not been refunded. Refund it in Cashfree first, then delete the ${what}`
    );
  }
  // Nobody can pay or cancel one that was paid in another currency.
  if (
    links
      .filter(({ paidInOtherCurrency }) => !paidInOtherCurrency)
      .some(isOneOf(OPEN_LINK_STATUSES))
  ) {
    throw new ConvexError(
      `This ${what} has an open payment link. Cancel the link first, then delete the ${what}`
    );
  }
}

export async function assertInvoiceHasNoLinkMoney(ctx: QueryCtx, invoiceId: Id<"invoices">) {
  await assertNoLinkMoney(
    "invoice",
    async (status) =>
      await ctx.db
        .query("paymentLinks")
        .withIndex("by_invoiceId_and_status", (q) =>
          q.eq("invoiceId", invoiceId).eq("status", status)
        )
        .collect()
  );
}

export async function assertJobCardHasNoLinkMoney(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  await assertNoLinkMoney(
    "Job Card",
    async (status) =>
      await ctx.db
        .query("paymentLinks")
        .withIndex("by_jobCardId_and_status", (q) =>
          q.eq("jobCardId", jobCardId).eq("status", status)
        )
        .collect()
  );
}
