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
import { cancelLink, type LinkLookup, lookUpLink, readCashfreeLink } from "./cashfreeLink";
import type { PaymentLinkDeps } from "./gateway";
import {
  type KnownLink,
  LinkNotSavedError,
  type LinkSession,
  makeLink,
  notifyUrl,
  recordFound,
  recordNotCreated,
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
/** Each round clears up one earlier link. An invoice hardly ever has more than one. */
const MAX_ROUNDS = 8;

/**
 * Where Cashfree sends the browser after a payment: this path on our own address, with the payment
 * to ask about. The page itself is not built yet. This is the one place to change it.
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

const wasPaid = (lookup: LinkLookup) =>
  lookup.kind === "found" &&
  (lookup.link.paidMinor > 0 || ["PAID", "PARTIALLY_PAID"].includes(lookup.link.status));

type Step = FunctionReturnType<typeof api.customerPayments.prepareMyPayment>;
type StepOf<Kind extends Step["kind"]> = Extract<Step, { kind: Kind }>;

/** The page is there already. Null when Cashfree has closed it, which is written down first. */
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
  return { link, madeBy, url };
}

/** Closes a page that must not be paid any more. A payment that got there first wins. */
async function closePage(session: LinkSession, link: KnownLink) {
  const reply = await cancelLink(session.call, link.linkId)
    .then((answered) => readCashfreeLink(answered, link))
    .catch(() => null);
  const lookup: LinkLookup = reply
    ? { kind: "found", link: reply }
    : await lookUpLink(session.call, link);
  if (wasPaid(lookup)) {
    throw new Refused("payment_processing", link.id);
  }
  if (lookup.kind !== "found" || lookup.link.status === "ACTIVE") {
    throw new Refused("payment_unconfirmed");
  }
  await save("cancel", link, () => recordFound(session, link, lookup.link));
}

/** Finds out what became of an earlier link, so that its money is not asked for twice. */
async function settleEarlierLink(
  session: LinkSession,
  { cancelIfOpen, link }: StepOf<"settle">
): Promise<void> {
  const lookup = await lookUpLink(session.call, link);
  if (lookup.kind === "no_answer") {
    throw new Refused("payment_unconfirmed");
  }
  if (lookup.kind === "missing") {
    const status = await save("check", link, () => recordNotCreated(session, link, "not_found"));
    if (status === "active" || status === "creating") {
      throw new Refused("payment_unconfirmed");
    }
    return;
  }
  await save("check", link, () => recordFound(session, link, lookup.link));
  if (wasPaid(lookup)) {
    throw new Refused("payment_processing", link.id);
  }
  if (cancelIfOpen && lookup.link.status === "ACTIVE") {
    await closePage(session, link);
  }
}

/** Asks Cashfree for a new page. Null when it turns out to be closed already. */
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
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each round starts from what the last one settled.
    const step = await send(
      api.customerPayments.prepareMyPayment,
      { invoiceId, requestId, serverSecret },
      transport
    );
    if (step.kind === "settle") {
      await settleEarlierLink(session, step);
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
  const { linkId, orderIds, payment } = found;
  if (payment.state === "waiting" || payment.state === "failed") {
    const lookup = await lookUpLink(session.call, { amountMinor: payment.amountMinor, linkId });
    const state = wasPaid(lookup) ? ("processing" as const) : payment.state;
    return {
      payment: {
        ...payment,
        message: PAYMENT_MESSAGES[state],
        openUrl: state === "waiting" ? payment.openUrl : null,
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
