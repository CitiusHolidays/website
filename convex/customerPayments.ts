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
import { isTakenAway } from "./lib/customerTripAccessHolds";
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
  const organized = pages
    .flat()
    .filter((row) => row.role === "organizer" && row.capabilities.includes("view_confirmed_trip"));
  const taken = await Promise.all(organized.map((row) => isTakenAway(ctx, row)));
  return { identityIds, journeys: organized.filter((_row, index) => !taken[index]) };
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

/**
 * The one rule for what a customer may be asked for: everything still open on the invoice, the
 * page in question included, never adds up to more than is due. A link that was paid counts until
 * its notice moves the invoice, so its money is not asked for a second time. Every page passes
 * here before the customer gets it, whoever made it and however they get to it.
 */
function asksTooMuch(open: Doc<"paymentLinks">[], dueMinor: number, newPageMinor = 0) {
  const asked = open.reduce((sum, { amountMinor }) => sum + amountMinor, newPageMinor);
  return asked > dueMinor;
}

/** The pages among an invoice's open links that the customer can be given now. */
function openPayments(
  open: Doc<"paymentLinks">[],
  dueMinor: number,
  now: number
): Infer<typeof openPaymentValidator>[] {
  if (asksTooMuch(open, dueMinor)) {
    return [];
  }
  return open.flatMap((link) =>
    link.status === "active" && link.url && link.expiresAt > now
      ? {
          amountMinor: link.amountMinor,
          expiresAt: new Date(link.expiresAt).toISOString(),
          madeBy: madeBy(link),
          paymentId: link._id,
          url: link.url,
        }
      : []
  );
}

/**
 * Whether an open link has to be closed at Cashfree: a customer's own page once the open links ask
 * for too much, and any link past its end. A link staff sent is theirs to cancel before that.
 */
function mustClose(
  link: Doc<"paymentLinks">,
  open: Doc<"paymentLinks">[],
  dueMinor: number,
  now: number
) {
  return (
    link.expiresAt <= now ||
    (link.customerEntitlementId !== undefined && asksTooMuch(open, dueMinor))
  );
}

const oldestFirst = (left: Doc<"paymentLinks">, right: Doc<"paymentLinks">) =>
  left.createdAt - right.createdAt;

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
            openPayments: openPayments(open.sort(oldestFirst), dueMinor, now),
            receivedMinor: minorOf(invoice.receivedAmount),
            totalMinor: minorOf(invoice.expectedAmount),
          };
        })
    );
  },
  returns: v.union(v.array(invoiceValidator), v.null()),
});

const paymentJourneyValidator = v.object({
  destination: v.string(),
  journeyId: v.string(),
  travelEndDate: v.string(),
  travelStartDate: v.string(),
});

async function paymentJourney(ctx: QueryCtx, row: Entitlement) {
  const offer = row.confirmedOfferId
    ? await ctx.db.get("confirmedOffers", row.confirmedOfferId)
    : null;
  const jobCardId = offer ? null : await journeyJobId(ctx, row);
  const trip = offer ?? (jobCardId && (await ctx.db.get("jobCards", jobCardId)));
  return {
    destination: trip?.destination ?? "",
    journeyId: String(row.confirmedOfferId ?? row._id),
    travelEndDate: trip?.travelEndDate ?? "",
    travelStartDate: trip?.travelStartDate ?? "",
  };
}

/**
 * The journeys whose invoices the caller may see, for the way in from the Account and the heading of
 * the payment page. Empty for everyone else, and while customer payments are switched off.
 */
export const listMyJourneys = query({
  args: {},
  handler: async (ctx) => {
    if (!(await customerPaymentsAreOn(ctx))) {
      return [];
    }
    const caller = await organizedJourneys(ctx);
    return await Promise.all((caller?.journeys ?? []).map((row) => paymentJourney(ctx, row)));
  },
  returns: v.array(paymentJourneyValidator),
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
  /** The journey it belongs to, as `listMyInvoices` takes it. */
  journeyId: v.string(),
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
  const organizer = invoice && (await organizerOf(ctx, invoice.jobCardId));
  if (!(link && invoice && organizer)) {
    return null;
  }
  const dueMinor = minorOf(invoice.balanceAmount);
  const open = await openLinksOf(ctx, invoice._id);
  const page = openPayments(open, dueMinor, now).find(({ paymentId }) => paymentId === link._id);
  const payment = {
    amountMinor: link.amountMinor,
    currency: "INR" as const,
    expiresAt: new Date(link.expiresAt).toISOString(),
    invoiceId: link.invoiceId,
    journeyId: String(organizer.entitlement.confirmedOfferId ?? organizer.entitlement._id),
    madeBy: madeBy(link),
    openUrl: page?.url ?? null,
    paidMinor: link.receivedMinor + link.refundedMinor,
    paymentId: link._id,
    refundedMinor: link.refundedMinor,
    state: paymentState(link.status),
  };
  const isOpen = open.some(({ _id }) => _id === link._id);
  return { link, mustClose: isOpen && mustClose(link, open, dueMinor, now), payment };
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

function otherCurrencyState({ paidInOtherCurrency }: Doc<"paymentLinks">) {
  if (!paidInOtherCurrency) {
    return null;
  }
  return paidInOtherCurrency.leftMinor > 0 ? ("held" as const) : ("refunded" as const);
}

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
      mustClose: found.mustClose,
      orderIds: [...new Set(facts.flatMap(({ orderId }) => orderId ?? []))],
      otherCurrency: otherCurrencyState(found.link),
      payment: found.payment,
    };
  },
  returns: v.union(
    v.object({
      linkId: v.string(),
      /** Its page must not be paid any more: close it at Cashfree. */
      mustClose: v.boolean(),
      /** Cashfree's orders behind the link, where its refunds are. */
      orderIds: v.array(v.string()),
      /** Paid in another currency than the invoice's, and whether Citius still has that money. */
      otherCurrency: v.union(v.literal("held"), v.literal("refunded"), v.null()),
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
/** An earlier link that has to be cleared up before the customer gets a page. */
const settleValidator = v.object({
  ...knownLinkFields,
  /** Close it at Cashfree if it can still be paid. */
  cancelIfOpen: v.boolean(),
});
const knownLink = (link: Doc<"paymentLinks">) => ({
  amountMinor: link.amountMinor,
  expiresAt: link.expiresAt,
  id: link._id,
  linkId: link.linkId,
});

/** The customer's own page for all that is due, when an earlier try to have it made broke off. */
async function findOwnRetry(
  ctx: QueryCtx,
  open: Doc<"paymentLinks">[],
  entitlement: Entitlement,
  identityIds: string[],
  same: { dueMinor: number; purpose: string; serverSecret: string }
) {
  const link = open.find(
    ({ customerEntitlementId, status }) =>
      status === "creating" && customerEntitlementId === entitlement._id
  );
  if (!link) {
    return;
  }
  const contact = await callerContact(ctx, identityIds);
  return (await isSameCustomerLink(link, entitlement, contact, same))
    ? { contact, link }
    : undefined;
}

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
 * What has to happen to earlier links before a page may be given, if anything. `checked` holds
 * the open links that Cashfree has just called unpaid. `page` is the one the customer would get.
 */
function linksToSettle(
  open: Doc<"paymentLinks">[],
  page: Doc<"paymentLinks"> | undefined,
  { checked, dueMinor, now }: { checked: Set<string>; dueMinor: number; now: number }
) {
  const closing = open.filter((link) => mustClose(link, open, dueMinor, now));
  const unknown = open.filter(
    (link) => link !== page && !(link.status === "active" && checked.has(link._id))
  );
  return (closing.length > 0 ? closing : unknown).map((link) => ({
    ...knownLink(link),
    cancelIfOpen: closing.length > 0,
  }));
}

/** What the link this very request made says, before anything else is looked at. */
function assertRequestIsUnpaid(own: Doc<"paymentLinks"> | null, invoiceId: Id<"invoices">) {
  if (own && own.invoiceId !== invoiceId) {
    refuse("request_used");
  }
  if (own?.status === "paid" || own?.status === "part_refunded") {
    refuse("already_paid", own._id);
  }
}

/** Money came in on one of the invoice's links in another currency, and Citius still has it. */
async function hasOtherCurrency(ctx: QueryCtx, invoiceId: Id<"invoices">) {
  const links = await ctx.db
    .query("paymentLinks")
    .withIndex("by_invoiceId_and_createdAt", (q) => q.eq("invoiceId", invoiceId))
    .take(MAX_LINKS_FOR_CUSTOMER);
  return links.some(({ paidInOtherCurrency }) => (paidInOtherCurrency?.leftMinor ?? 0) > 0);
}

/** Writes down a new page for all that is due, before Cashfree hears of it. */
async function writeNewPage(
  ctx: MutationCtx,
  serverSecret: string,
  {
    clientRequestId,
    dueMinor,
    entitlement,
    identityIds,
    invoice,
    purpose,
  }: {
    clientRequestId: string;
    dueMinor: number;
    entitlement: Entitlement;
    identityIds: string[];
    invoice: Doc<"invoices">;
    purpose: string;
  }
) {
  const now = Date.now();
  const contact = await callerContact(ctx, identityIds);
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
      recipientDigest: await paymentLinkRecipientDigest(serverSecret, {
        ...contact,
        clientRequestId,
      }),
    },
    now
  );
  const link = await ctx.db.get("paymentLinks", id);
  return link ? createStep(link, contact) : refuse("unavailable");
}

/**
 * Server-only, for the signed-in customer: what to do next so that they can pay what is due.
 * `open` is a page that is there already, a staff link included. `create` is one to ask Cashfree
 * for, written down here first. `settle` names earlier links to clear up before that: the route
 * asks Cashfree about them, closes those that must not be paid any more, and calls again with the
 * ones it found unpaid in `checkedIds`.
 *
 * Both kinds of page come out of the same two checks: no other link of the invoice is in doubt,
 * and nothing asks for too much (asksTooMuch).
 */
export const prepareMyPayment = mutation({
  args: {
    checkedIds: v.optional(v.array(v.id("paymentLinks"))),
    invoiceId: v.string(),
    requestId: v.string(),
    serverSecret: v.string(),
  },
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
    assertRequestIsUnpaid(own, invoice._id);
    const dueMinor = minorOf(invoice.balanceAmount);
    // The page this request made comes first, then the oldest.
    const isOwn = ({ _id }: Doc<"paymentLinks">) => Number(_id === own?._id);
    const open = (await openLinksOf(ctx, invoice._id)).sort(
      (left, right) => isOwn(right) - isOwn(left) || oldestFirst(left, right)
    );
    if (
      !open.some(({ createdByStaffId }) => createdByStaffId) &&
      (await hasOtherCurrency(ctx, invoice._id))
    ) {
      // Nobody can add that payment by itself. Staff refund it, or send a link of their own.
      refuse("link_out_of_date");
    }
    const settling = { checked: new Set<string>(args.checkedIds), dueMinor, now };
    if (dueMinor < MIN_DUE_MINOR) {
      // The customer's own pages go first: one of them may still be on a screen.
      const links = linksToSettle(
        open.filter(({ customerEntitlementId }) => customerEntitlementId),
        undefined,
        settling
      );
      return links.length > 0 ? { kind: "settle" as const, links } : refuse("nothing_due");
    }
    const pageOf = ({ _id }: Doc<"paymentLinks">) =>
      openPayments(open, dueMinor, now).find(({ paymentId }) => paymentId === _id);
    const ready = open.find(pageOf);
    const purpose = `Invoice ${invoice.invoiceNumber}`;
    const retry = ready
      ? undefined
      : await findOwnRetry(ctx, open, entitlement, identityIds, {
          dueMinor,
          purpose,
          serverSecret: args.serverSecret,
        });
    const links = linksToSettle(open, ready ?? retry?.link, settling);
    if (links.length > 0) {
      return { kind: "settle" as const, links };
    }
    if (own && !open.some(isOwn)) {
      refuse("request_used");
    }
    if (asksTooMuch(open, dueMinor, ready || retry ? 0 : dueMinor)) {
      // Only links from staff are left. Together they ask for more than is due now, and staff see
      // so on the invoice.
      refuse("link_out_of_date");
    }
    const page = ready && pageOf(ready);
    if (ready && page) {
      return { kind: "open" as const, link: knownLink(ready), madeBy: page.madeBy, url: page.url };
    }
    if (retry) {
      await ctx.db.patch("paymentLinks", retry.link._id, {
        createAttempts: retry.link.createAttempts + 1,
        lastAttemptAt: now,
      });
      return createStep(retry.link, retry.contact);
    }
    return await writeNewPage(ctx, args.serverSecret, {
      clientRequestId,
      dueMinor,
      entitlement,
      identityIds,
      invoice,
      purpose,
    });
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
    v.object({ kind: v.literal("settle"), links: v.array(settleValidator) })
  ),
});
