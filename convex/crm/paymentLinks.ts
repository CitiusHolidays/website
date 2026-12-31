import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { isGuestEmail } from "../lib/guestContacts";
import { formatMoney } from "../lib/money";
import { assertPaymentMutationSecret } from "../lib/paymentMutationAuth";
import { readPhoneNumber } from "../lib/phoneNumber";
import { getVisibleJob } from "./jobCardVisibility";
import {
  createActivity,
  getPortalAccess,
  PERMISSIONS,
  type PortalAccess,
  requireStaff,
} from "./lib";
import { resolveOperationalControl } from "./lib/operationalControls";
import {
  nextLinkStatus,
  OPEN_LINK_STATUSES,
  otherCurrencyValidator,
  type PaymentLinkStatus,
  paymentLinkStatusValidator,
  statusWithoutMoney,
} from "./lib/paymentLinkMoney";
import { paymentLinkRecipientDigest } from "./lib/paymentLinkRecipient";
import { paymentLinkRefusal } from "./lib/paymentLinkRefusal";
import { assertInGroup, loadWritableJob, requireWritableJob } from "./tourManagerGroupScope";

/**
 * Payment links staff send for an invoice. The portal routes (src/lib/paymentLinks) do the talking
 * to Cashfree: `prepare` writes the link down before Cashfree hears of it, and the recorders below
 * write down what Cashfree answered. None of them touches money: that comes only from signed
 * notifications (crm/paymentLinkEvents). See docs/PAYMENT_LINKS.md.
 */

const PAYMENT_LINKS_CONTROL = "payments.cashfree_payment_links";
const MAX_LINKS_PER_INVOICE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_EXPIRY_DAYS = 30;
const MIN_AMOUNT_MINOR = 100;
const MAX_NAME_LENGTH = 100;
const MAX_PURPOSE_LENGTH = 500;
const CLIENT_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;
const TEN_DIGITS = /^[6-9]\d{9}$/;
const PHONE_SEPARATORS = /[\s().-]/g;
/** Longer than a create request can run, so "Cashfree has no such link" is then final. */
const CREATE_SETTLED_AFTER_MS = 2 * 60 * 1000;
const RECENT_ACTIVITY = 50;

const rowValidator = v.object({
  amountMinor: v.number(),
  canCancel: v.boolean(),
  /** Cashfree was asked about it after its end, so what it said then is known here. */
  checkedAfterEnd: v.boolean(),
  createdAt: v.string(),
  createdByName: v.string(),
  customerName: v.string(),
  expiresAt: v.string(),
  id: v.id("paymentLinks"),
  paidInOtherCurrency: v.union(otherCurrencyValidator, v.null()),
  purpose: v.string(),
  receivedMinor: v.number(),
  refundedMinor: v.number(),
  sentTo: v.object({
    email: v.boolean(),
    emailHint: v.union(v.string(), v.null()),
    phoneEnding: v.string(),
    sms: v.boolean(),
  }),
  status: paymentLinkStatusValidator,
  url: v.union(v.string(), v.null()),
});

/** Cashfree was asked about the link after its end. */
const checkedAfterEnd = (link: Doc<"paymentLinks">) => link.updatedAt > link.expiresAt;

function presentLink(link: Doc<"paymentLinks">, canManage: boolean): Infer<typeof rowValidator> {
  return {
    amountMinor: link.amountMinor,
    canCancel: canManage && link.status === "active" && !link.paidInOtherCurrency,
    checkedAfterEnd: checkedAfterEnd(link),
    createdAt: new Date(link.createdAt).toISOString(),
    createdByName: link.createdByName,
    customerName: link.customerName,
    expiresAt: new Date(link.expiresAt).toISOString(),
    id: link._id,
    paidInOtherCurrency: link.paidInOtherCurrency ?? null,
    purpose: link.purpose,
    receivedMinor: link.receivedMinor,
    refundedMinor: link.refundedMinor,
    sentTo: {
      email: link.notifyEmail,
      emailHint: link.emailHint ?? null,
      phoneEnding: link.phoneEnding,
      sms: link.notifySms,
    },
    status: link.status,
    url: link.url ?? null,
  };
}

async function linksAreOn(ctx: QueryCtx) {
  const control = await resolveOperationalControl(ctx, PAYMENT_LINKS_CONTROL, { at: Date.now() });
  return control.enabled;
}

async function canManageLinks(ctx: QueryCtx, access: PortalAccess, jobCardId: Id<"jobCards">) {
  if (!access.permissions.includes(PERMISSIONS.MANAGE_FINANCE)) {
    return false;
  }
  return (await loadWritableJob(ctx, access, jobCardId))?.scope.kind === "jobCard";
}

/** An invoice's links, newest first. Empty for an invoice the caller may not see. */
export const listForInvoice = query({
  args: { invoiceId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
    const invoiceId = ctx.db.normalizeId("invoices", args.invoiceId);
    const invoice = invoiceId ? await ctx.db.get("invoices", invoiceId) : null;
    if (!(invoice && (await getVisibleJob(ctx, access, invoice.jobCardId)))) {
      return { canManage: false, enabled: false, links: [] };
    }
    const [canManage, enabled, links] = await Promise.all([
      canManageLinks(ctx, access, invoice.jobCardId),
      linksAreOn(ctx),
      ctx.db
        .query("paymentLinks")
        .withIndex("by_invoiceId_and_createdAt", (q) => q.eq("invoiceId", invoice._id))
        .order("desc")
        .take(MAX_LINKS_PER_INVOICE),
    ]);
    return { canManage, enabled, links: links.map((link) => presentLink(link, canManage)) };
  },
  returns: v.object({
    canManage: v.boolean(),
    /** "Cashfree payment links" is on in Live Feature Controls. */
    enabled: v.boolean(),
    links: v.array(rowValidator),
  }),
});

/** What Cashfree is sent: "+" and digits. Ten bare digits are read as Indian on this form only. */
function requirePhone(raw: string) {
  const bare = raw.trim().replace(PHONE_SEPARATORS, "");
  const reading = readPhoneNumber(TEN_DIGITS.test(bare) ? `+91${bare}` : raw);
  if (reading.kind !== "international") {
    throw paymentLinkRefusal(
      400,
      "Enter a 10 digit Indian mobile number, or the full number with its country code"
    );
  }
  return reading.number;
}

function readEmail(raw: string | undefined, sendEmail: boolean) {
  const email = raw?.trim().toLowerCase() ?? "";
  if (!email && sendEmail) {
    throw paymentLinkRefusal(400, "Enter an email address, or untick sending it by email");
  }
  if (email && !isGuestEmail(email)) {
    throw paymentLinkRefusal(400, "Enter a valid email address");
  }
  return email || undefined;
}

/** "a•••@example.com": enough to recognise the address, not to write to it. */
function emailHint(email: string) {
  const at = email.lastIndexOf("@");
  return `${at > 1 ? email[0] : ""}•••${email.slice(at)}`;
}

function requireText(raw: string, label: string, maxLength: number) {
  const text = raw.trim();
  if (!text || text.length > maxLength) {
    throw paymentLinkRefusal(400, `${label} must be 1 to ${maxLength} characters`);
  }
  return text;
}

const prepareArgs = v.object({
  amountMinor: v.number(),
  clientRequestId: v.string(),
  customerEmail: v.optional(v.string()),
  customerName: v.string(),
  customerPhone: v.string(),
  expiresInDays: v.number(),
  invoiceId: v.string(),
  purpose: v.string(),
  sendEmail: v.boolean(),
  sendSms: v.boolean(),
  serverSecret: v.string(),
});

function readRequest(args: Infer<typeof prepareArgs>) {
  if (!CLIENT_REQUEST_ID.test(args.clientRequestId)) {
    throw paymentLinkRefusal(400, "Reload the page and try again");
  }
  if (!(Number.isSafeInteger(args.amountMinor) && args.amountMinor >= MIN_AMOUNT_MINOR)) {
    throw paymentLinkRefusal(400, "Enter an amount of at least INR 1, with at most two decimals");
  }
  if (
    !Number.isInteger(args.expiresInDays) ||
    args.expiresInDays < 1 ||
    args.expiresInDays > MAX_EXPIRY_DAYS
  ) {
    throw paymentLinkRefusal(400, `A link can stay open for 1 to ${MAX_EXPIRY_DAYS} days`);
  }
  const phone = requirePhone(args.customerPhone);
  const email = readEmail(args.customerEmail, args.sendEmail);
  return {
    email,
    expiresInMs: args.expiresInDays * DAY_MS,
    kept: {
      amountMinor: args.amountMinor,
      clientRequestId: args.clientRequestId,
      customerName: requireText(args.customerName, "The customer's name", MAX_NAME_LENGTH),
      emailHint: email ? emailHint(email) : undefined,
      notifyEmail: args.sendEmail,
      notifySms: args.sendSms,
      phoneEnding: phone.slice(-4),
      purpose: requireText(args.purpose, "What the payment is for", MAX_PURPOSE_LENGTH),
    },
    phone,
  };
}

type LinkRequest = ReturnType<typeof readRequest> & { recipientDigest: string };

function isSameRequest(
  link: Doc<"paymentLinks">,
  { expiresInMs, kept, recipientDigest }: LinkRequest,
  invoiceId: Id<"invoices">,
  staffId: PortalAccess["staffId"]
) {
  return (
    link.invoiceId === invoiceId &&
    link.createdByStaffId === staffId &&
    link.expiresAt - link.createdAt === expiresInMs &&
    link.amountMinor === kept.amountMinor &&
    link.customerName === kept.customerName &&
    link.notifyEmail === kept.notifyEmail &&
    link.notifySms === kept.notifySms &&
    link.purpose === kept.purpose &&
    link.recipientDigest === recipientDigest
  );
}

/** What to tell staff whose corrected details came with the id of a link already asked for. */
function otherDetailsMessage(status: PaymentLinkStatus) {
  switch (status) {
    case "active":
    case "creating":
      return "This form already asked for a link with other details, and that link may already have gone to the earlier phone number or email. Press Check status on it below, and Cancel link if the customer should not use it. Then press the button again if you still want a new link.";
    case "failed":
      return "The link this form asked for first was not created. Press the button again to make one with these details.";
    default:
      return "This form already made a link with other details. Look at it below, then press the button again if you still want a new link.";
  }
}

/**
 * The invoice's links that may still bring in money, one past its end included. One that was paid in
 * another currency brings in no more: Cashfree takes one payment on a link.
 */
export async function openLinksOf(ctx: QueryCtx, invoiceId: Id<"invoices">) {
  const open = await Promise.all(
    OPEN_LINK_STATUSES.map((status) =>
      ctx.db
        .query("paymentLinks")
        .withIndex("by_invoiceId_and_status", (q) =>
          q.eq("invoiceId", invoiceId).eq("status", status)
        )
        .take(MAX_LINKS_PER_INVOICE)
    )
  );
  return open.flat().filter((link) => !link.paidInOtherCurrency);
}

/**
 * The invoice's balance less what its other unsettled links may still bring in. A link past its
 * end counts too until Cashfree closes it: it may have been paid at the last moment. Staff must
 * have checked it since, which `moveLink` shows in `updatedAt`.
 */
async function assertStillOwed(
  ctx: MutationCtx,
  invoice: Doc<"invoices">,
  amountMinor: number,
  options: { except?: Id<"paymentLinks">; now: number }
) {
  const open = await openLinksOf(ctx, invoice._id);
  const others = open.filter((link) => link._id !== options.except);
  const balance = Math.round(invoice.balanceAmount * 100);
  const unchecked = others.find((link) => link.expiresAt <= options.now && !checkedAfterEnd(link));
  if (unchecked && balance >= MIN_AMOUNT_MINOR) {
    throw paymentLinkRefusal(
      409,
      `The earlier link for ${formatMoney(unchecked.amountMinor / 100)} is past its expiry time, and it may have been paid just before. Press Check status on it below before you make another`
    );
  }
  const promised = others.reduce((sum, link) => sum + link.amountMinor, 0);
  const owed = balance - promised;
  if (owed < MIN_AMOUNT_MINOR) {
    throw paymentLinkRefusal(
      409,
      promised > 0 && balance >= MIN_AMOUNT_MINOR
        ? "This invoice's open payment links already cover what it still owes"
        : "This invoice has nothing left to pay"
    );
  }
  if (amountMinor > owed) {
    throw paymentLinkRefusal(
      409,
      `Ask for at most ${formatMoney(owed / 100)}: that is what this invoice still owes${promised > 0 ? ", less its other open links" : ""}`
    );
  }
}

async function loadManagedInvoice(ctx: QueryCtx, access: PortalAccess, rawInvoiceId: string) {
  const invoiceId = ctx.db.normalizeId("invoices", rawInvoiceId);
  const invoice = invoiceId ? await ctx.db.get("invoices", invoiceId) : null;
  if (!invoice) {
    throw paymentLinkRefusal(409, "This invoice no longer exists");
  }
  const { scope } = await requireWritableJob(ctx, access, invoice.jobCardId);
  assertInGroup(scope, {});
  return invoice;
}

/** Who a link is by: a staff member, or the customer it is for (customerPayments). */
type LinkMaker = Pick<
  Doc<"paymentLinks">,
  "createdByName" | "createdByStaffId" | "customerEntitlementId"
>;

export async function insertLink(
  ctx: MutationCtx,
  maker: LinkMaker,
  invoice: Doc<"invoices">,
  request: Pick<LinkRequest, "expiresInMs" | "kept" | "recipientDigest">,
  now: number
) {
  const earlier = await ctx.db
    .query("paymentLinks")
    .withIndex("by_invoiceId_and_createdAt", (q) => q.eq("invoiceId", invoice._id))
    .take(MAX_LINKS_PER_INVOICE);
  if (earlier.length === MAX_LINKS_PER_INVOICE) {
    throw paymentLinkRefusal(409, `An invoice can have at most ${MAX_LINKS_PER_INVOICE} links`);
  }
  return await ctx.db.insert("paymentLinks", {
    ...maker,
    ...request.kept,
    createAttempts: 1,
    createdAt: now,
    expiresAt: now + request.expiresInMs,
    idempotencyKey: crypto.randomUUID(),
    invoiceId: invoice._id,
    jobCardId: invoice.jobCardId,
    lastAttemptAt: now,
    linkId: `cit_${crypto.randomUUID().replaceAll("-", "")}`,
    receivedMinor: 0,
    recipientDigest: request.recipientDigest,
    refundedMinor: 0,
    status: "creating",
    updatedAt: now,
  });
}

/**
 * Server-only, for the signed-in staff member: writes the link down before Cashfree is asked for
 * it. The same `clientRequestId` always gives the same link, with the same id and idempotency key
 * for Cashfree, so a request that broke off can be sent again without a second link.
 */
export const prepare = mutation({
  args: prepareArgs,
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
    const invoice = await loadManagedInvoice(ctx, access, args.invoiceId);
    const typed = readRequest(args);
    const now = Date.now();
    const [recipientDigest, earlier] = await Promise.all([
      paymentLinkRecipientDigest(args.serverSecret, {
        clientRequestId: args.clientRequestId,
        email: typed.email,
        phone: typed.phone,
      }),
      ctx.db
        .query("paymentLinks")
        .withIndex("by_clientRequestId", (q) => q.eq("clientRequestId", args.clientRequestId))
        .unique(),
    ]);
    const request = { ...typed, recipientDigest };
    if (earlier && !isSameRequest(earlier, request, invoice._id, access.staffId)) {
      throw paymentLinkRefusal(409, otherDetailsMessage(earlier.status), { newRequest: true });
    }
    let link = earlier;
    if (!earlier || earlier.status === "creating") {
      if (!(await linksAreOn(ctx))) {
        throw paymentLinkRefusal(
          503,
          earlier && earlier.createAttempts > 0
            ? "Payment links are switched off now, but the customer may already have the link this form asked for. Press Check status on it below"
            : "Payment links are switched off. Nothing was sent"
        );
      }
      await assertStillOwed(ctx, invoice, request.kept.amountMinor, { except: earlier?._id, now });
      if (earlier) {
        await ctx.db.patch("paymentLinks", earlier._id, {
          createAttempts: earlier.createAttempts + 1,
          lastAttemptAt: now,
        });
      }
      const maker = { createdByName: access.name, createdByStaffId: access.staffId };
      const id = earlier?._id ?? (await insertLink(ctx, maker, invoice, request, now));
      link = await ctx.db.get("paymentLinks", id);
    }
    if (!link) {
      throw new ConvexError("Payment link not found");
    }
    return {
      customerEmail: request.email ?? null,
      customerPhone: request.phone,
      expiresAt: link.expiresAt,
      id: link._id,
      idempotencyKey: link.idempotencyKey,
      linkId: link.linkId,
      status: link.status,
      url: link.url ?? null,
    };
  },
  returns: v.object({
    customerEmail: v.union(v.string(), v.null()),
    /** As Cashfree is sent it. It is not stored. */
    customerPhone: v.string(),
    expiresAt: v.number(),
    id: v.id("paymentLinks"),
    idempotencyKey: v.string(),
    /** The link's id at Cashfree. */
    linkId: v.string(),
    status: paymentLinkStatusValidator,
    url: v.union(v.string(), v.null()),
  }),
});

async function loadLink(ctx: QueryCtx, rawId: string) {
  const id = ctx.db.normalizeId("paymentLinks", rawId);
  const link = id ? await ctx.db.get("paymentLinks", id) : null;
  if (!link) {
    throw paymentLinkRefusal(409, "This payment link no longer exists");
  }
  return link;
}

/** Server-only: checks that the signed-in staff member may cancel or check the link. */
export const getForStaffAction = query({
  args: { id: v.string(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
    const link = await loadLink(ctx, args.id);
    const { scope } = await requireWritableJob(ctx, access, link.jobCardId);
    assertInGroup(scope, {});
    return {
      amountMinor: link.amountMinor,
      expiresAt: link.expiresAt,
      id: link._id,
      linkId: link.linkId,
      paidInOtherCurrency: link.paidInOtherCurrency ?? null,
      paidMinor: link.receivedMinor + link.refundedMinor,
      status: link.status,
    };
  },
  returns: v.object({
    amountMinor: v.number(),
    expiresAt: v.number(),
    id: v.id("paymentLinks"),
    linkId: v.string(),
    paidInOtherCurrency: v.union(otherCurrencyValidator, v.null()),
    /** Payments recorded from signed notifications, before refunds. */
    paidMinor: v.number(),
    status: paymentLinkStatusValidator,
  }),
});

/**
 * Server-only, after staff changed an invoice's sums: its open links that must not be paid any more.
 * That is a link that alone asks for more than is due now, and a page a customer opened when all
 * open links together do. Links from staff that fit one by one are left for staff to choose from.
 */
export const listOutdated = query({
  args: { invoiceId: v.string(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
    const invoice = await loadManagedInvoice(ctx, access, args.invoiceId);
    const open = await openLinksOf(ctx, invoice._id);
    const dueMinor = Math.round(invoice.balanceAmount * 100);
    const askedMinor = open.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
    return open
      .filter(
        ({ amountMinor, customerEntitlementId }) =>
          amountMinor > dueMinor || (customerEntitlementId && askedMinor > dueMinor)
      )
      .map(({ _id, amountMinor, linkId }) => ({ amountMinor, id: _id, linkId }));
  },
  returns: v.array(
    v.object({ amountMinor: v.number(), id: v.id("paymentLinks"), linkId: v.string() })
  ),
});

const statusResult = v.object({ status: paymentLinkStatusValidator });

/** The staff member the route speaks for, or the link's maker when their session just ended. */
async function actorFor(ctx: MutationCtx, link: Doc<"paymentLinks">): Promise<PortalAccess> {
  const access = await getPortalAccess(ctx);
  return access.allowed
    ? access
    : { allowed: true, email: "", name: link.createdByName, permissions: [], roles: [] };
}

/** Also shows, in `updatedAt`, that Cashfree was asked about an open link after its end. */
async function moveLink(
  ctx: MutationCtx,
  link: Doc<"paymentLinks">,
  reported: PaymentLinkStatus,
  fields: { url?: string } = {}
) {
  const status = nextLinkStatus(link.status, [reported], {
    paidMinor: link.receivedMinor + link.refundedMinor,
    receivedMinor: link.receivedMinor,
  });
  if (link.statusBeforeMoney) {
    // Money decides the status now, but it can turn out not to count.
    const statusBeforeMoney = statusWithoutMoney(link, [reported]);
    if (statusBeforeMoney !== link.statusBeforeMoney) {
      await ctx.db.patch("paymentLinks", link._id, { statusBeforeMoney });
    }
  }
  const now = Date.now();
  const firstAfterEnd = now > link.expiresAt && !checkedAfterEnd(link);
  if (status !== link.status || (fields.url && fields.url !== link.url) || firstAfterEnd) {
    await ctx.db.patch("paymentLinks", link._id, { ...fields, status, updatedAt: now });
  }
  return { changed: status !== link.status, status };
}

async function logLink(
  ctx: MutationCtx,
  link: Doc<"paymentLinks">,
  action: "cancelled" | "closed" | "created" | "failed"
) {
  const invoice = await ctx.db.get("invoices", link.invoiceId);
  const words = {
    cancelled: "payment link cancelled",
    closed: "payment link closed after its time: Cashfree does not know it",
    created: "payment link created",
    failed: "payment link was not created at Cashfree",
  };
  await createActivity(ctx, await actorFor(ctx, link), {
    action: `payment_link_${action}`,
    entityId: link.invoiceId,
    entityType: "invoice",
    message: `${invoice?.invoiceNumber ?? "Deleted invoice"}: ${formatMoney(link.amountMinor / 100)} ${words[action]}`,
    metadata: { linkId: link.linkId },
  });
}

/** A double press, or Cashfree's own notice arriving first, must not log it twice or not at all. */
async function cancellationIsLogged(ctx: QueryCtx, link: Doc<"paymentLinks">) {
  const recent = await ctx.db
    .query("activityLogs")
    .withIndex("by_entity", (q) => q.eq("entityType", "invoice").eq("entityId", link.invoiceId))
    .order("desc")
    .take(RECENT_ACTIVITY);
  return recent.some(
    (row) => row.action === "payment_link_cancelled" && row.metadata?.linkId === link.linkId
  );
}

/**
 * Whether the invoice's open links, this one included, ask for more than is due at this moment. Asked
 * in the transaction that writes a page down: a change of the invoice either came before, and is seen
 * here, or comes after, and then its own clean-up finds the page at Cashfree.
 */
async function asksTooMuchNow(ctx: QueryCtx, { invoiceId }: Doc<"paymentLinks">) {
  const [invoice, open] = await Promise.all([
    ctx.db.get("invoices", invoiceId),
    openLinksOf(ctx, invoiceId),
  ]);
  const asked = open.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  return asked > Math.round((invoice?.balanceAmount ?? 0) * 100);
}

/** Server-only: Cashfree has the link, at this address. */
export const recordCreated = mutation({
  args: { id: v.id("paymentLinks"), serverSecret: v.string(), url: v.string() },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const link = await loadLink(ctx, args.id);
    const { status } = await moveLink(ctx, link, "active", { url: args.url });
    if (!link.url) {
      await logLink(ctx, link, "created");
    }
    const tooMuch = status === "active" && (await asksTooMuchNow(ctx, link));
    return tooMuch ? { status, tooMuch } : { status };
  },
  returns: statusResult.extend({
    /** It can be paid, but not for what is due now: nobody may be given it. */
    tooMuch: v.optional(v.boolean()),
  }),
});

/** Why a create request brought no link. Only `busy` leaves the same request to be sent again. */
const noLinkReason = v.union(
  /** Cashfree was too busy to read this one request, so that request made nothing. */
  v.literal("busy"),
  /** Cashfree, asked for the link, says it has none. */
  v.literal("not_found"),
  /** Cashfree refused this one request. An earlier one may have made the link. */
  v.literal("refused"),
  /** It refused the link's details and then said that it has no link from an earlier try either. */
  v.literal("refused_and_not_found")
);

/** Whether a link still being created can be given up: it could be live at Cashfree otherwise. */
function noLinkExists(link: Doc<"paymentLinks">, reason: Infer<typeof noLinkReason>) {
  switch (reason) {
    case "busy":
      return false;
    case "refused":
      return link.createAttempts === 1;
    case "refused_and_not_found":
      // Every try is the same request with the same idempotency key, so the refusal is for all.
      return true;
    default:
      return link.createAttempts === 0 || Date.now() - link.lastAttemptAt > CREATE_SETTLED_AFTER_MS;
  }
}

/**
 * Server-only: a create request made no link, or Cashfree says it has none. A link it once had is
 * closed only after the link's own time: it may sit in another Cashfree account, where the
 * customer could still pay it.
 */
export const recordCreateFailed = mutation({
  args: {
    id: v.id("paymentLinks"),
    reason: noLinkReason,
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const link = await loadLink(ctx, args.id);
    if (link.status === "active") {
      if (args.reason !== "not_found" || Date.now() <= link.expiresAt) {
        return { status: link.status };
      }
      const closed = await moveLink(ctx, link, "expired");
      await logLink(ctx, link, "closed");
      return { status: closed.status };
    }
    if (args.reason === "busy" && link.status === "creating") {
      await ctx.db.patch("paymentLinks", link._id, {
        createAttempts: Math.max(0, link.createAttempts - 1),
      });
    }
    if (!noLinkExists(link, args.reason)) {
      return { status: link.status };
    }
    const { changed, status } = await moveLink(ctx, link, "failed");
    if (changed) {
      await logLink(ctx, link, "failed");
    }
    return { status };
  },
  returns: statusResult,
});

/** Server-only: Cashfree says the link can no longer be paid. */
export const recordStatus = mutation({
  args: {
    /** True only for the request that cancelled it, so the activity log names who did. */
    byStaff: v.boolean(),
    id: v.id("paymentLinks"),
    serverSecret: v.string(),
    status: v.union(v.literal("cancelled"), v.literal("expired")),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const link = await loadLink(ctx, args.id);
    const { status } = await moveLink(ctx, link, args.status);
    // A payment that got here first keeps the link paid: nothing was cancelled then.
    const cancelled = args.byStaff && args.status === "cancelled" && status === "cancelled";
    if (cancelled && !(await cancellationIsLogged(ctx, link))) {
      await logLink(ctx, link, "cancelled");
    }
    return { status };
  },
  returns: statusResult,
});
