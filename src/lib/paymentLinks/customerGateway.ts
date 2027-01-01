import { api } from "@convex/_generated/api";
import {
  CUSTOMER_PAYMENT_REFUSALS,
  type CustomerPaymentCode,
} from "@convex/lib/customerPaymentCodes";
import { fetchMutation, fetchQuery } from "convex/nextjs";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { fetchConvexTokenFromHeaders } from "@/lib/auth-server";
import { refundsByPayment } from "@/lib/cashfree/bookingOrders";
import { cashfreeRequest, readCashfreeConfig } from "@/lib/cashfree/client";
import { isCrossSiteBrowserRequest } from "@/lib/http/crossSiteRequest";
import { readJsonBodyWithinLimit } from "@/lib/http/readJsonBody";
import { isJsonObject } from "@/lib/jsonValue";
import { getPaymentMutationSecret } from "@/lib/paymentVerification";
import { isRuntimeString } from "@/lib/runtimeValues";
import { type LinkLookup, lookUpLink } from "./cashfreeLink";
import { closePage, wasPaid } from "./closePage";
import type { PaymentLinkDeps } from "./gateway";
import {
  type KnownLink,
  LinkNotSavedError,
  type LinkSession,
  makeLink,
  notifyUrl,
  recordFound,
  recordNotCreated,
  recordOpen,
  refusesAccount,
  save,
} from "./linkAtCashfree";

/**
 * A customer pays their own invoice, on the website (cookies) or in the app (their Convex token as
 * a bearer). Convex decides who may, how much, and what to do next; this only talks to Cashfree.
 * What the customer is asked for and told never comes from the browser. docs/CUSTOMER_PAYMENTS.md
 */

const BODY_LIMIT_BYTES = 1024;
const BEARER = /^Bearer\s+(\S+)$/i;
/** How Convex answers a token it does not accept: expired, or not one of ours. */
const TOKEN_REFUSED = /"code":\s*"(?:InvalidAuthHeader|NoAuthProvider|Unauthenticated)"/;
/** Each round settles what the one before it found. Two or three do, unless others press too. */
const MAX_ROUNDS = 8;

/**
 * Where Cashfree sends the browser after a payment: this path on our own address, with the payment
 * to ask about (src/app/(authenticated)/account/payments).
 */
const RETURN_PATH = "/account/payments";

class Refused extends Error {
  readonly code: CustomerPaymentCode;
  readonly paymentId?: string;

  constructor(code: CustomerPaymentCode, paymentId?: string) {
    super(code);
    this.code = code;
    this.paymentId = paymentId;
  }
}

function respond<Reply>(body: Reply, status = 200) {
  return Response.json(body, { headers: { "Cache-Control": "no-store" }, status });
}

function isPaymentCode(code: string): code is CustomerPaymentCode {
  return Object.hasOwn(CUSTOMER_PAYMENT_REFUSALS, code);
}

function refusalFor<Thrown>(error: Thrown) {
  if (error instanceof Refused) {
    return error;
  }
  if (error instanceof LinkNotSavedError) {
    // Cashfree may have the page, but the customer was not given it. The next try finds it.
    return new Refused("payment_unconfirmed");
  }
  if (error instanceof ConvexError) {
    const { data } = error;
    if (
      isJsonObject(data) &&
      data.kind === "customer_payment_refused" &&
      isRuntimeString(data.code) &&
      isPaymentCode(data.code)
    ) {
      return new Refused(data.code, isRuntimeString(data.paymentId) ? data.paymentId : undefined);
    }
  }
  if (error instanceof Error && TOKEN_REFUSED.test(error.message)) {
    return new Refused("signed_out");
  }
  // The error's own message can repeat what was sent, so only its name is written down.
  console.error(`Customer payment failed: ${error instanceof Error ? error.name : "unknown"}`);
  return new Refused("unavailable");
}

async function answer(
  request: Request,
  deps: PaymentLinkDeps,
  work: (session: LinkSession) => Promise<object>
) {
  try {
    return respond(await work(await openSession(request, deps)));
  } catch (error) {
    const { code, paymentId } = refusalFor(error);
    const { error: words, status } = CUSTOMER_PAYMENT_REFUSALS[code];
    return respond({ code, error: words, paymentId }, status);
  }
}

async function openSession(request: Request, deps: PaymentLinkDeps): Promise<LinkSession> {
  const env = deps.env ?? process.env;
  // No page can make a browser send a bearer of its choosing without this site's consent, so only
  // a request that rides on cookies has to prove where it came from.
  const bearer = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer && isCrossSiteBrowserRequest(request, env)) {
    throw new Refused("origin_not_allowed");
  }
  const config = readCashfreeConfig(env);
  const serverSecret = getPaymentMutationSecret(env);
  const url = env.NEXT_PUBLIC_CONVEX_URL?.trim();
  const webhookUrl = notifyUrl(env);
  if (!(config && serverSecret && url && webhookUrl)) {
    throw new Refused("payments_off");
  }
  const token = bearer ?? (await (deps.tokenFor ?? fetchConvexTokenFromHeaders)(request.headers));
  if (!token) {
    throw new Refused("signed_out");
  }
  const callCashfree =
    deps.callCashfree ?? ((settings, input) => cashfreeRequest(input, { config: settings }));
  return {
    call: (input) => callCashfree(config, input),
    read: deps.read ?? fetchQuery,
    send: deps.send ?? fetchMutation,
    serverSecret,
    transport: { token, url },
    webhookUrl,
  };
}

type Step = FunctionReturnType<typeof api.customerPayments.prepareMyPayment>;
type StepOf<Kind extends Step["kind"]> = Extract<Step, { kind: Kind }>;

/**
 * The page is there already. Null when Cashfree has closed it, or when the invoice changed while we
 * asked: the next round then settles it. Either is written down first.
 */
async function giveOpenPage(session: LinkSession, { link, madeBy, url }: StepOf<"open">) {
  const lookup = await lookUpLink(session.call, link);
  if (wasPaid(lookup)) {
    throw new Refused("payment_processing", link.id);
  }
  if (lookup.kind === "missing") {
    // It may belong to another Cashfree account. Nobody here would hear of a payment on it.
    throw new Refused("link_out_of_date");
  }
  if (lookup.kind === "found" && lookup.link.status !== "ACTIVE") {
    await save("check", link, () => recordFound(session, link, lookup.link));
    return null;
  }
  // Without an answer it is still the same page, and it can be paid once only.
  const { status, tooMuch } = await save("check", link, () => recordOpen(session, link, url));
  return status === "active" && !tooMuch ? { link, madeBy, url } : null;
}

/** Closes a page that asks for too much. One that is still open, or was paid, ends the request. */
async function endPage(session: LinkSession, link: KnownLink) {
  const outcome = await closePage(session, link);
  if (outcome !== "closed") {
    throw outcome === "paid"
      ? new Refused("payment_processing", link.id)
      : new Refused("payment_unconfirmed");
  }
}

/**
 * Finds out what became of one earlier link. Returns whether it is still open and unpaid; a link
 * that was paid, or that nobody can say anything about, ends the request.
 */
async function settleEarlierLink(
  session: LinkSession,
  link: StepOf<"settle">["links"][number],
  lookup: LinkLookup
) {
  if (lookup.kind === "no_answer") {
    throw new Refused("payment_unconfirmed");
  }
  if (lookup.kind === "missing") {
    const now = await save("check", link, () => recordNotCreated(session, link, "not_found"));
    if (now === "creating") {
      throw new Refused("payment_unconfirmed");
    }
    if (now === "active") {
      // As in giveOpenPage: nobody here would hear of a payment on it.
      throw new Refused("link_out_of_date");
    }
    return false;
  }
  await save("check", link, () => recordFound(session, link, lookup.link));
  if (lookup.link.status !== "ACTIVE") {
    return false;
  }
  if (!link.cancelIfOpen) {
    return true;
  }
  await endPage(session, link);
  return false;
}

/** Clears up the earlier links. Returns the ones that are open, and that Cashfree calls unpaid. */
async function settleEarlierLinks(session: LinkSession, { links }: StepOf<"settle">) {
  const asked = await Promise.all(
    links.map(async (link) => ({ link, lookup: await lookUpLink(session.call, link) }))
  );
  // Before anything else is said or done: a payment that is on its way settles the question.
  const paid = asked.find(({ lookup }) => wasPaid(lookup));
  if (paid) {
    throw new Refused("payment_processing", paid.link.id);
  }
  // All of them are settled before one that could not be ends the request.
  const settled = await Promise.allSettled(
    asked.map(async ({ link, lookup }) =>
      (await settleEarlierLink(session, link, lookup)) ? [link.id] : []
    )
  );
  return settled.flatMap((result) => {
    if (result.status === "rejected") {
      throw result.reason;
    }
    return result.value;
  });
}

/**
 * Asks Cashfree for a new page. Null when it is closed already, or closed here because the invoice
 * changed while Cashfree was making it: staff's own clean-up may have come before the page did.
 */
async function openNewPage(session: LinkSession, step: StepOf<"create">) {
  const { customerEmail, customerName, customerPhone, link, purpose } = step;
  const returnUrl = new URL(RETURN_PATH, session.webhookUrl);
  returnUrl.searchParams.set("payment", link.id);
  const made = await makeLink(
    session,
    link,
    {
      customerEmail,
      customerName,
      customerPhone,
      expiresAt: link.expiresAt,
      purpose,
      returnUrl: returnUrl.toString(),
      sendEmail: false,
      sendSms: false,
    },
    step.idempotencyKey
  );
  switch (made.kind) {
    case "made":
      if (made.tooMuch) {
        await endPage(session, link);
        return null;
      }
      return made.status === "active" ? { link, madeBy: "customer" as const, url: made.url } : null;
    case "refused":
      throw new Refused(refusesAccount(made.error) ? "payments_off" : "provider_refused");
    case "refused_after_unknown":
      throw new Refused("payment_unconfirmed");
    default:
      throw new Refused("provider_unavailable");
  }
}

async function pay(session: LinkSession, request: Request) {
  const read = await readJsonBodyWithinLimit(request, BODY_LIMIT_BYTES);
  const body = read.ok && "value" in read ? read.value : null;
  if (!(isJsonObject(body) && isRuntimeString(body.invoiceId) && isRuntimeString(body.requestId))) {
    throw new Refused("invalid_request");
  }
  const { invoiceId, requestId } = body;
  const { send, serverSecret, transport } = session;
  let checkedIds: KnownLink["id"][] = [];
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each round starts from what the last one settled.
    const step = await send(
      api.customerPayments.prepareMyPayment,
      { checkedIds, invoiceId, requestId, serverSecret },
      transport
    );
    if (step.kind === "settle") {
      checkedIds = [...checkedIds, ...(await settleEarlierLinks(session, step))];
      continue;
    }
    const page =
      step.kind === "open" ? await giveOpenPage(session, step) : await openNewPage(session, step);
    if (page) {
      return {
        payment: {
          amountMinor: page.link.amountMinor,
          currency: "INR",
          expiresAt: new Date(page.link.expiresAt).toISOString(),
          madeBy: page.madeBy,
          openUrl: page.url,
          paymentId: page.link.id,
          state: "waiting",
        },
      };
    }
  }
  throw new Refused("payment_unconfirmed");
}

const PAYMENT_MESSAGES = {
  failed: "No payment was received, and this payment page is closed.",
  paid: "We have received your payment.",
  part_refunded: "We have received your payment, and part of it has been refunded.",
  processing:
    "Your payment has gone through and is being added to your invoice. Please do not pay again.",
  refunded: "Your payment has been refunded.",
  waiting:
    "We have not received your payment yet. If you have just paid, please wait a few minutes before you try again.",
} as const;

/** The page was paid in another currency than the invoice's. */
const OTHER_CURRENCY_MESSAGES = {
  held: "Your payment came in, but not in Indian rupees, so it was not added to your invoice automatically. Please do not pay again. Contact us and we will settle it with you.",
  refunded: "Your payment was not in Indian rupees, and it has been refunded.",
} as const;

/**
 * What Cashfree says of a payment our record still has open. One it has closed is written down, and
 * one that must not be paid any more is closed. The page's address goes out only while Cashfree
 * has nothing against it.
 */
async function lookAtOpenPayment(
  session: LinkSession,
  link: KnownLink,
  {
    madeBy,
    mustClose,
    url,
  }: { madeBy: "citius" | "customer"; mustClose: boolean; url: string | null }
): Promise<{ canPay: boolean; state: "failed" | "processing" | "waiting" }> {
  const lookup = await lookUpLink(session.call, link);
  if (wasPaid(lookup)) {
    return { canPay: false, state: "processing" };
  }
  if (lookup.kind !== "found") {
    const now =
      lookup.kind === "no_answer" && url
        ? await save("check", link, () => recordOpen(session, link, url))
        : null;
    return { canPay: now?.status === "active" && !now.tooMuch, state: "waiting" };
  }
  const writeDown = () => save("check", link, () => recordFound(session, link, lookup.link));
  if (lookup.link.status !== "ACTIVE") {
    await writeDown();
    return { canPay: false, state: "failed" };
  }
  const { tooMuch } = await writeDown();
  // A link from staff that asks for too much is theirs to cancel (customerPayments:mustClose).
  if (!(mustClose || (tooMuch && madeBy === "customer"))) {
    return { canPay: !tooMuch, state: "waiting" };
  }
  const outcome = await closePage(session, link);
  const states = { closed: "failed", paid: "processing", unknown: "waiting" } as const;
  return { canPay: false, state: states[outcome] };
}

/** Money can still turn up on a page our record has as closed. */
async function lookAtClosedPayment(session: LinkSession, link: KnownLink) {
  const paid = wasPaid(await lookUpLink(session.call, link));
  return { canPay: false, state: paid ? ("processing" as const) : ("failed" as const) };
}

/** Refunds that were started and have not come back yet. Null when Cashfree does not say. */
async function pendingRefundMinor({ call }: LinkSession, orderId: string) {
  try {
    const path = `/orders/${encodeURIComponent(orderId)}/refunds`;
    const refunds = refundsByPayment(orderId, await call({ method: "GET", path }));
    return [...refunds.values()].reduce((sum, refund) => sum + refund.refundPendingMinor, 0);
  } catch {
    return null;
  }
}

/**
 * What became of a payment. Whether it was paid or refunded comes from our own record alone. What
 * Cashfree says now is added in words that promise nothing: a payment it has but whose notice has
 * not come, and a refund that was started but is not back.
 */
async function describePayment(session: LinkSession, paymentId: string) {
  const { read, serverSecret, transport } = session;
  const found = await read(
    api.customerPayments.getMyPaymentForCheck,
    { paymentId, referenceNow: Date.now(), serverSecret },
    transport
  );
  if (!found) {
    throw new Refused("not_found");
  }
  const { linkId, mustClose, orderIds, otherCurrency, payment } = found;
  if (otherCurrency && (payment.state === "waiting" || payment.state === "failed")) {
    // Cashfree calls the page paid, and nothing will add that money to an invoice in rupees.
    return {
      payment: {
        ...payment,
        message: OTHER_CURRENCY_MESSAGES[otherCurrency],
        openUrl: null,
        refundPendingMinor: 0,
        state: otherCurrency === "held" ? "processing" : "failed",
      },
    };
  }
  if (payment.state === "waiting" || payment.state === "failed") {
    const link = { amountMinor: payment.amountMinor, id: payment.paymentId, linkId };
    const { canPay, state } =
      payment.state === "waiting"
        ? await lookAtOpenPayment(session, link, {
            madeBy: payment.madeBy,
            mustClose,
            url: payment.openUrl,
          })
        : await lookAtClosedPayment(session, link);
    return {
      payment: {
        ...payment,
        message: PAYMENT_MESSAGES[state],
        openUrl: canPay ? payment.openUrl : null,
        refundPendingMinor: 0,
        state,
      },
    };
  }
  const pending = await Promise.all(
    payment.state === "refunded"
      ? []
      : orderIds.map((orderId) => pendingRefundMinor(session, orderId))
  );
  const refundPendingMinor = pending.reduce<number>((sum, minor) => sum + (minor ?? 0), 0);
  const message = PAYMENT_MESSAGES[payment.state];
  return {
    payment: {
      ...payment,
      message:
        refundPendingMinor > 0
          ? `${message} A refund has been started, but the money has not been returned yet.`
          : message,
      refundPendingMinor,
    },
  };
}

/** POST { invoiceId, requestId }: the page to pay on. */
export async function handlePayInvoice(request: Request, deps: PaymentLinkDeps = {}) {
  return await answer(request, deps, async (session) => await pay(session, request));
}

/** GET: what became of one payment. */
export async function handlePaymentStatus(
  request: Request,
  paymentId: string,
  deps: PaymentLinkDeps = {}
) {
  return await answer(request, deps, async (session) => await describePayment(session, paymentId));
}
