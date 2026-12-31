import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { resolveOperationalControl } from "./crm/lib/operationalControls";
import type { PaymentLinkStatus } from "./crm/lib/paymentLinkMoney";
import { paymentLinkRecipientDigest } from "./crm/lib/paymentLinkRecipient";
import { factsOfLink } from "./crm/paymentLinkLedger";
import { insertLink, openLinksOf } from "./crm/paymentLinks";
import { assertReferenceNow } from "./crm/referenceTimePolicy";
import { authorizedCustomerIdentityIds } from "./lib/customerIdentityAccess";
import type { CustomerPaymentCode } from "./lib/customerPaymentCodes";
import { isGuestEmail } from "./lib/guestContacts";
import { assertPaymentMutationSecret } from "./lib/paymentMutationAuth";
import { readPhoneNumber } from "./lib/phoneNumber";

/**
 * A customer sees and pays the invoices of a journey they organize. The money goes the way of the
 * links staff send (crm/paymentLinks): one row per link, moved only by Cashfree's signed
 * notifications. The route (src/lib/paymentLinks/customerGateway) does the talking to Cashfree.
 * See docs/CUSTOMER_PAYMENTS.md.
 *
 * Only an organizer sees money (docs/customer-account/CONTEXT.md). Everyone else, a traveller on
 * the same trip included, gets the answer that a journey or invoice that does not exist gets.
 */

const CONTROL = "payments.customer_invoice_payments";

/**
 * How long a payment page the customer opened stays open. While it is open, staff cannot ask for
 * the same money with a link of their own, unless they cancel it. This is the one place to change it.
 */
const CUSTOMER_LINK_MS = 24 * 60 * 60 * 1000;

/** Cashfree takes nothing below INR 1. */
const MIN_DUE_MINOR = 100;
const MAX_ENTITLEMENTS = 200;
const MAX_INVOICES = 100;
/** An invoice holds 100 links in all. Customers stop earlier, so that staff can always make one. */
const MAX_LINKS_FOR_CUSTOMER = 60;
/** Pages that Cashfree refused to open, within a day. */
const MAX_FAILED_TRIES = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_NAME_LENGTH = 100;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The route passes on the code, and the id of the caller's own payment, and nothing else. */
function refuse(code: CustomerPaymentCode, paymentId?: Id<"paymentLinks">): never {
  const refusal = { code, kind: "customer_payment_refused" };
  throw new ConvexError(paymentId ? { ...refusal, paymentId } : refusal);
}

const minorOf = (rupees: number) => Math.round(rupees * 100);

type Entitlement = Doc<"customerJourneyEntitlements">;

/** The journeys whose prices the caller may see. Null when nobody is signed in. */
async function organizedJourneys(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  const identityIds = identity ? await authorizedCustomerIdentityIds(ctx, identity) : [];
  if (identityIds.length === 0) {
    return null;
  }
  const pages = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("customerJourneyEntitlements")
        .withIndex("by_authUserId_and_revokedAt", (q) =>
          q.eq("authUserId", authUserId).eq("revokedAt", undefined)
        )
        .order("desc")
        .take(MAX_ENTITLEMENTS)
    )
  );
  const journeys = pages
    .flat()
    .filter((row) => row.role === "organizer" && row.capabilities.includes("view_confirmed_trip"));
  return { identityIds, journeys };
}

/** The Job Card of a journey, as the Account and the app find it. */
async function journeyJobId(ctx: QueryCtx, { jobCardId, queryId }: Entitlement) {
  if (jobCardId || !queryId) {
    return jobCardId ?? null;
  }
  const job = await ctx.db
    .query("jobCards")
    .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
    .first();
  return job?._id ?? null;
}

async function customerPaymentsAreOn(ctx: QueryCtx) {
  const { enabled } = await resolveOperationalControl(ctx, CONTROL, { at: Date.now() });
  return enabled;
}

/** The caller's own way to a Job Card's money, or null. */
async function organizerOf(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const caller = await organizedJourneys(ctx);
  for (const entitlement of caller?.journeys ?? []) {
    // biome-ignore lint/performance/noAwaitInLoops: a customer organizes a handful of journeys, and the first match ends it.
    if ((await journeyJobId(ctx, entitlement)) === jobCardId) {
      return { entitlement, identityIds: caller?.identityIds ?? [] };
    }
  }
  return null;
}

const madeByValidator = v.union(v.literal("citius"), v.literal("customer"));
const madeBy = (link: Doc<"paymentLinks">) =>
  link.customerEntitlementId ? ("customer" as const) : ("citius" as const);

const openPaymentValidator = v.object({
  amountMinor: v.number(),
  expiresAt: v.string(),
  madeBy: madeByValidator,
  paymentId: v.id("paymentLinks"),
  url: v.string(),
});

/** The link as a page the customer can pay on now, or null. Never one for more than is due. */
function openPayment(
  link: Doc<"paymentLinks">,
  dueMinor: number,
  now: number
): Infer<typeof openPaymentValidator> | null {
  return link.status === "active" &&
    link.url &&
    link.amountMinor <= dueMinor &&
    link.expiresAt > now
    ? {
        amountMinor: link.amountMinor,
        expiresAt: new Date(link.expiresAt).toISOString(),
        madeBy: madeBy(link),
        paymentId: link._id,
        url: link.url,
      }
    : null;
}

const invoiceValidator = v.object({
  currency: v.literal("INR"),
  dueDate: v.union(v.string(), v.null()),
  dueMinor: v.number(),
  id: v.id("invoices"),
  invoiceNumber: v.string(),
  /** Pages the customer can pay on now, oldest first. */
  openPayments: v.array(openPaymentValidator),
  receivedMinor: v.number(),
  totalMinor: v.number(),
});

/**
 * The invoices of one journey, oldest first. `journeyId` is the `confirmedOfferId` of the Account's
 * trip packet or the `tripId` of the app. Null for anyone who does not organize that journey, for
 * one that does not exist, and while customer payments are switched off.
 */
export const listMyInvoices = query({
  args: { journeyId: v.string(), referenceNow: v.number() },
  handler: async (ctx, args) => {
    const now = assertReferenceNow(args.referenceNow);
    if (!(await customerPaymentsAreOn(ctx))) {
      return null;
    }
    const caller = await organizedJourneys(ctx);
    const journey = caller?.journeys.find(
      (row) => row._id === args.journeyId || row.confirmedOfferId === args.journeyId
    );
    if (!journey) {
      return null;
    }
    const jobCardId = await journeyJobId(ctx, journey);
    const invoices = jobCardId
      ? await ctx.db
          .query("invoices")
          .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
          .take(MAX_INVOICES)
      : [];
    return await Promise.all(
      invoices
        .filter((invoice) => invoice.status !== "Draft")
        .map(async (invoice) => {
          const dueMinor = minorOf(invoice.balanceAmount);
          const open = await openLinksOf(ctx, invoice._id);
          return {
            currency: "INR" as const,
            dueDate: invoice.dueDate || null,
            dueMinor,
            id: invoice._id,
            invoiceNumber: invoice.invoiceNumber,
            openPayments: open
              .sort((left, right) => left.createdAt - right.createdAt)
              .flatMap((link) => openPayment(link, dueMinor, now) ?? []),
            receivedMinor: minorOf(invoice.receivedAmount),
            totalMinor: minorOf(invoice.expectedAmount),
          };
        })
    );
  },
  returns: v.union(v.array(invoiceValidator), v.null()),
});

/** What the customer is told. Only money that signed notifications recorded counts as paid. */
const paymentStateValidator = v.union(
  v.literal("failed"),
  v.literal("paid"),
  v.literal("part_refunded"),
  v.literal("refunded"),
  v.literal("waiting")
);

function paymentState(status: PaymentLinkStatus): Infer<typeof paymentStateValidator> {
  switch (status) {
    case "active":
    case "creating":
      return "waiting";
    case "cancelled":
    case "expired":
    case "failed":
      return "failed";
    default:
      return status;
  }
}

const paymentFields = {
  amountMinor: v.number(),
  currency: v.literal("INR"),
  expiresAt: v.string(),
  invoiceId: v.id("invoices"),
  madeBy: madeByValidator,
  /** The page to pay on, while it can be paid. */
  openUrl: v.union(v.string(), v.null()),
  /** What the customer paid on this link, before refunds. */
  paidMinor: v.number(),
  paymentId: v.id("paymentLinks"),
  refundedMinor: v.number(),
  state: paymentStateValidator,
};

async function loadMyPayment(ctx: QueryCtx, rawId: string, now: number) {
  const id = ctx.db.normalizeId("paymentLinks", rawId);
  const link = id ? await ctx.db.get("paymentLinks", id) : null;
  const invoice = link && (await ctx.db.get("invoices", link.invoiceId));
  if (!(link && invoice && (await organizerOf(ctx, invoice.jobCardId)))) {
    return null;
  }
  const payment = {
    amountMinor: link.amountMinor,
    currency: "INR" as const,
    expiresAt: new Date(link.expiresAt).toISOString(),
    invoiceId: link.invoiceId,
    madeBy: madeBy(link),
    openUrl: openPayment(link, minorOf(invoice.balanceAmount), now)?.url ?? null,
    paidMinor: link.receivedMinor + link.refundedMinor,
    paymentId: link._id,
    refundedMinor: link.refundedMinor,
    state: paymentState(link.status),
  };
  return { link, payment };
}

/**
 * One payment as our own records have it. Null for anyone but an organizer of its journey. It
 * answers while customer payments are switched off too, for payments already under way.
 */
export const getMyPayment = query({
  args: { paymentId: v.string(), referenceNow: v.number() },
  handler: async (ctx, args) => {
    const found = await loadMyPayment(ctx, args.paymentId, assertReferenceNow(args.referenceNow));
    return found?.payment ?? null;
  },
  returns: v.union(v.object(paymentFields), v.null()),
});

/** Server-only: the same, with what the route needs to ask Cashfree about it. */
export const getMyPaymentForCheck = query({
  args: { paymentId: v.string(), referenceNow: v.number(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const found = await loadMyPayment(ctx, args.paymentId, assertReferenceNow(args.referenceNow));
    if (!found) {
      return null;
    }
    const facts = await factsOfLink(ctx, found.link.linkId);
    return {
      linkId: found.link.linkId,
      orderIds: [...new Set(facts.flatMap(({ orderId }) => orderId ?? []))],
      payment: found.payment,
    };
  },
  returns: v.union(
    v.object({
      linkId: v.string(),
      /** Cashfree's orders behind the link, where its refunds are. */
      orderIds: v.array(v.string()),
      payment: v.object(paymentFields),
    }),
    v.null()
  ),
});

async function callerContact(ctx: QueryCtx, identityIds: string[]) {
  const profiles = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("userProfiles")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
        .unique()
    )
  );
  const profile = profiles.find(Boolean);
  const phone = readPhoneNumber(profile?.phoneNumber ?? "");
  if (phone.kind !== "international") {
    refuse("phone_required");
  }
  const email = profile?.email.trim().toLowerCase() ?? "";
  return {
    email: isGuestEmail(email) ? email : undefined,
    name: profile?.name.trim().slice(0, MAX_NAME_LENGTH) || "Customer",
    phone: phone.number,
  };
}
type Contact = Awaited<ReturnType<typeof callerContact>>;

async function assertTriesLeft(ctx: QueryCtx, invoiceId: Id<"invoices">, now: number) {
  const links = await ctx.db
    .query("paymentLinks")
    .withIndex("by_invoiceId_and_createdAt", (q) => q.eq("invoiceId", invoiceId))
    .take(MAX_LINKS_FOR_CUSTOMER);
  const failed = links.filter(
    (link) =>
      link.customerEntitlementId && link.status === "failed" && link.createdAt > now - DAY_MS
  );
  if (links.length >= MAX_LINKS_FOR_CUSTOMER || failed.length >= MAX_FAILED_TRIES) {
    refuse("too_many_tries");
  }
}

/** Whether a link still being made is this customer's, for the very same page. */
async function isSameCustomerLink(
  link: Doc<"paymentLinks">,
  entitlement: Entitlement,
  contact: Contact,
  { dueMinor, purpose, serverSecret }: { dueMinor: number; purpose: string; serverSecret: string }
) {
  const { clientRequestId } = link;
  return (
    link.customerEntitlementId === entitlement._id &&
    link.amountMinor === dueMinor &&
    link.customerName === contact.name &&
    link.purpose === purpose &&
    link.recipientDigest ===
      (await paymentLinkRecipientDigest(serverSecret, { ...contact, clientRequestId }))
  );
}

/** What became of the link this very request made, when it can no longer be paid. */
function assertRequestIsOpen(own: Doc<"paymentLinks">, invoiceId: Id<"invoices">) {
  if (own.invoiceId === invoiceId && (own.status === "paid" || own.status === "part_refunded")) {
    refuse("already_paid", own._id);
  }
  if (own.invoiceId !== invoiceId || !(own.status === "active" || own.status === "creating")) {
    refuse("request_used");
  }
}

/** The caller's invoice, or the same refusal for every reason they may not have it. */
async function loadMyInvoice(ctx: QueryCtx, rawInvoiceId: string) {
  const invoiceId = ctx.db.normalizeId("invoices", rawInvoiceId);
  const invoice = invoiceId ? await ctx.db.get("invoices", invoiceId) : null;
  const organizer =
    invoice && invoice.status !== "Draft" ? await organizerOf(ctx, invoice.jobCardId) : null;
  return invoice && organizer ? { ...organizer, invoice } : refuse("not_found");
}

const knownLinkFields = {
  amountMinor: v.number(),
  expiresAt: v.number(),
  id: v.id("paymentLinks"),
  linkId: v.string(),
};
const knownLink = (link: Doc<"paymentLinks">) => ({
  amountMinor: link.amountMinor,
  expiresAt: link.expiresAt,
  id: link._id,
  linkId: link.linkId,
});

/** The next request to Cashfree for a link of the customer's own: the same one for every retry. */
function createStep(link: Doc<"paymentLinks">, contact: Contact) {
  return {
    customerEmail: contact.email ?? null,
    customerName: link.customerName,
    customerPhone: contact.phone,
    idempotencyKey: link.idempotencyKey,
    kind: "create" as const,
    link: knownLink(link),
    purpose: link.purpose,
  };
}

/**
 * Server-only, for the signed-in customer: what to do next so that they can pay what is due.
 * `open` is a page that is there already, a staff link included. `create` is one to ask Cashfree
 * for, written down here first. `settle` is an earlier link that has to be cleared up before
 * anything more is asked for: the route asks Cashfree about it, closes it if it is still open, and
 * calls again. New money is asked for only when no other link is open, for the whole balance.
 */
export const prepareMyPayment = mutation({
  args: { invoiceId: v.string(), requestId: v.string(), serverSecret: v.string() },
  handler: async (ctx: MutationCtx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    if (!REQUEST_ID.test(args.requestId)) {
      refuse("invalid_request");
    }
    if (!(await customerPaymentsAreOn(ctx))) {
      refuse("payments_off");
    }
    const { entitlement, identityIds, invoice } = await loadMyInvoice(ctx, args.invoiceId);
    const now = Date.now();
    // Under the caller's own journey: nobody can reach or block a link with someone else's id.
    const clientRequestId = `customer:${entitlement._id}:${args.requestId.toLowerCase()}`;
    const own = await ctx.db
      .query("paymentLinks")
      .withIndex("by_clientRequestId", (q) => q.eq("clientRequestId", clientRequestId))
      .unique();
    if (own) {
      assertRequestIsOpen(own, invoice._id);
    }
    const dueMinor = minorOf(invoice.balanceAmount);
    const open = (await openLinksOf(ctx, invoice._id)).sort((left, right) =>
      // The page this request made comes first, then the oldest.
      left._id === own?._id ? -1 : left.createdAt - right.createdAt
    );
    if (dueMinor < MIN_DUE_MINOR) {
      refuse("nothing_due");
    }
    for (const link of open) {
      const page = openPayment(link, dueMinor, now);
      if (page) {
        return { kind: "open" as const, link: knownLink(link), madeBy: page.madeBy, url: page.url };
      }
    }
    const ended = open.find(({ expiresAt }) => expiresAt <= now);
    if (ended) {
      return { cancelIfOpen: true, kind: "settle" as const, link: knownLink(ended) };
    }
    if (
      open.some(
        ({ amountMinor, customerEntitlementId }) => amountMinor > dueMinor && !customerEntitlementId
      )
    ) {
      // Staff asked for more than is due now, and see so on the invoice. Their link is theirs to
      // cancel, and paying it would be paying too much.
      refuse("link_out_of_date");
    }
    const contact = await callerContact(ctx, identityIds);
    const purpose = `Invoice ${invoice.invoiceNumber}`;
    const [waiting] = open;
    if (waiting) {
      const same = { dueMinor, purpose, serverSecret: args.serverSecret };
      if (
        waiting.status !== "creating" ||
        !(await isSameCustomerLink(waiting, entitlement, contact, same))
      ) {
        // An open page of the customer's own that asks for more than is due now goes. One that
        // Cashfree has not confirmed yet is only looked up: it may be staff's.
        const cancelIfOpen = waiting.status === "active";
        return { cancelIfOpen, kind: "settle" as const, link: knownLink(waiting) };
      }
      await ctx.db.patch("paymentLinks", waiting._id, {
        createAttempts: waiting.createAttempts + 1,
        lastAttemptAt: now,
      });
      return createStep(waiting, contact);
    }
    await assertTriesLeft(ctx, invoice._id, now);
    const id = await insertLink(
      ctx,
      { createdByName: `${contact.name} (customer)`, customerEntitlementId: entitlement._id },
      invoice,
      {
        expiresInMs: CUSTOMER_LINK_MS,
        kept: {
          amountMinor: dueMinor,
          clientRequestId,
          customerName: contact.name,
          emailHint: undefined,
          notifyEmail: false,
          notifySms: false,
          phoneEnding: contact.phone.slice(-4),
          purpose,
        },
        recipientDigest: await paymentLinkRecipientDigest(args.serverSecret, {
          ...contact,
          clientRequestId,
        }),
      },
      now
    );
    const link = await ctx.db.get("paymentLinks", id);
    return link ? createStep(link, contact) : refuse("unavailable");
  },
  returns: v.union(
    v.object({
      customerEmail: v.union(v.string(), v.null()),
      customerName: v.string(),
      /** As Cashfree is sent it. It is not stored. */
      customerPhone: v.string(),
      idempotencyKey: v.string(),
      kind: v.literal("create"),
      link: v.object(knownLinkFields),
      purpose: v.string(),
    }),
    v.object({
      kind: v.literal("open"),
      link: v.object(knownLinkFields),
      madeBy: madeByValidator,
      url: v.string(),
    }),
    v.object({
      /** Close it at Cashfree if it can still be paid. */
      cancelIfOpen: v.boolean(),
      kind: v.literal("settle"),
      link: v.object(knownLinkFields),
    })
  ),
});
