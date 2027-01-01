import type { WithoutSystemFields } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { mutation } from "../_generated/server";
import { assertPaymentMutationSecret } from "../lib/paymentMutationAuth";
import { linkByLinkId, linkIdsTouchedBy, reportSharedOrder, settleLink } from "./paymentLinkLedger";

/**
 * Cashfree's signed notifications about payment links. Each is stored once as a fact, and the
 * links it touches are then worked out again from all their facts (docs/PAYMENT_LINKS.md), so
 * repeats and any order of arrival end in the same money.
 */

const linkEventValidator = v.union(
  v.object({
    amountMinor: v.number(),
    currency: v.string(),
    kind: v.literal("payment"),
    linkId: v.optional(v.string()),
    orderId: v.string(),
    paymentId: v.string(),
  }),
  v.object({
    amountMinor: v.number(),
    kind: v.literal("link_order"),
    linkId: v.string(),
    orderId: v.string(),
  }),
  v.object({
    kind: v.literal("link_status"),
    linkId: v.string(),
    status: v.union(v.literal("cancelled"), v.literal("expired")),
  }),
  v.object({
    amountMinor: v.number(),
    automatic: v.boolean(),
    kind: v.literal("refund"),
    orderId: v.optional(v.string()),
    paymentId: v.optional(v.string()),
    refundId: v.string(),
  })
);

type LinkEvent = Infer<typeof linkEventValidator>;
type NewFact = Omit<WithoutSystemFields<Doc<"paymentLinkFacts">>, "createdAt">;

const MAX_ID_LENGTH = 200;

function factOf(event: LinkEvent): NewFact {
  switch (event.kind) {
    case "payment":
      return { ...event, providerKey: `payment:${event.paymentId}` };
    case "link_order":
      return { ...event, providerKey: `link_order:${event.linkId}:${event.orderId}` };
    case "link_status": {
      const { kind, linkId, status } = event;
      return { kind, linkId, linkStatus: status, providerKey: `link_status:${linkId}:${status}` };
    }
    case "refund": {
      const { refundId, ...refund } = event;
      return { ...refund, providerKey: `refund:${refundId}` };
    }
    default:
      return event satisfies never;
  }
}

function assertUsable(event: LinkEvent) {
  const ids = [
    "linkId" in event ? event.linkId : undefined,
    "orderId" in event ? event.orderId : undefined,
    "paymentId" in event ? event.paymentId : undefined,
    "refundId" in event ? event.refundId : undefined,
  ];
  if (ids.some((id) => id !== undefined && (id.length === 0 || id.length > MAX_ID_LENGTH))) {
    throw new ConvexError("Invalid payment link event id");
  }
  if (
    "amountMinor" in event &&
    !(Number.isSafeInteger(event.amountMinor) && event.amountMinor >= 0)
  ) {
    throw new ConvexError("Invalid payment link event amount");
  }
}

/** The link id a fact keeps when a repeat names another one: the first, unless only the other is ours. */
async function keptLinkId(ctx: MutationCtx, known?: string, repeated?: string) {
  if (!(known && repeated) || known === repeated) {
    return known ?? repeated;
  }
  console.error(`Cashfree named two payment links for one payment: ${known}, ${repeated}`);
  const knownIsOurs = (await linkByLinkId(ctx, known)) !== null;
  return knownIsOurs || !(await linkByLinkId(ctx, repeated)) ? known : repeated;
}

/**
 * Stores the fact, or adds to the stored one what an earlier copy of the same event left out.
 * The first amount stands: Cashfree never changes it, so another one is only reported.
 */
async function keepFact(ctx: MutationCtx, fact: NewFact) {
  const known = await ctx.db
    .query("paymentLinkFacts")
    .withIndex("by_providerKey", (q) => q.eq("providerKey", fact.providerKey))
    .unique();
  if (!known) {
    const id = await ctx.db.insert("paymentLinkFacts", { ...fact, createdAt: Date.now() });
    return { changed: true, id, isNew: true };
  }
  if (known.amountMinor !== fact.amountMinor) {
    console.error(`Cashfree sent a second amount for ${fact.providerKey}; the first one is kept`);
  }
  const added = {
    automatic: fact.kind === "refund" ? known.automatic || fact.automatic : undefined,
    linkId: await keptLinkId(ctx, known.linkId, fact.linkId),
    orderId: known.orderId ?? fact.orderId,
    paymentId: known.paymentId ?? fact.paymentId,
  };
  const changed =
    added.automatic !== known.automatic ||
    added.linkId !== known.linkId ||
    added.orderId !== known.orderId ||
    added.paymentId !== known.paymentId;
  if (changed) {
    await ctx.db.patch("paymentLinkFacts", known._id, added);
  }
  return { changed, id: known._id, isNew: false };
}

export const recordCashfreeLinkEvent = mutation({
  args: { event: linkEventValidator, serverSecret: v.string() },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    assertUsable(args.event);
    const kept = await keepFact(ctx, factOf(args.event));
    const fact = await ctx.db.get("paymentLinkFacts", kept.id);
    let { changed } = kept;
    let matched = false;
    if (fact && changed) {
      await reportSharedOrder(ctx, fact);
    }
    const linkIds = fact ? await linkIdsTouchedBy(ctx, fact) : [];
    for (const linkId of linkIds) {
      // biome-ignore lint/performance/noAwaitInLoops: two links can share an invoice, so each one settles on the amount the last left.
      const link = await linkByLinkId(ctx, linkId);
      if (fact && link) {
        matched = true;
        changed = (await settleLink(ctx, link, { ...kept, fact })) || changed;
      }
    }
    if (!changed) {
      return { outcome: "duplicate" as const };
    }
    return { outcome: matched ? ("applied" as const) : ("unmatched" as const) };
  },
  returns: v.object({
    outcome: v.union(v.literal("applied"), v.literal("duplicate"), v.literal("unmatched")),
  }),
});
