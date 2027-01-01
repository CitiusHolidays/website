import { api } from "@convex/_generated/api";
import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { fetchMutation, fetchQuery } from "convex/nextjs";
import { ConvexError } from "convex/values";
import { fetchConvexTokenFromHeaders } from "@/lib/auth-server";
import {
  type CashfreeConfig,
  type CashfreeRequestError,
  cashfreeRequest,
  readCashfreeConfig,
} from "@/lib/cashfree/client";
import { minorToRupees } from "@/lib/cashfree/money";
import { isAllowedSiteOrigin } from "@/lib/contact/spam-guard";
import { readJsonBodyWithinLimit } from "@/lib/http/readJsonBody";
import { isJsonObject, type JsonValue } from "@/lib/jsonValue";
import { getPaymentMutationSecret } from "@/lib/paymentVerification";
import { isRuntimeString } from "@/lib/runtimeValues";
import { type CashfreeCall, cancelLink, lookUpLink, readCashfreeLink } from "./cashfreeLink";
import { closePage } from "./closePage";
import {
  type ClosedLinks,
  PAYMENT_LINK_BODY_LIMIT_BYTES,
  type PaymentLinkFinding,
  type PaymentLinkResponse,
  parsePaymentLinkRequest,
} from "./contracts";
import {
  type KnownLink,
  LinkNotSavedError,
  type LinkSession,
  logFailure,
  makeLink,
  notifyUrl,
  type Operation,
  recordFound,
  recordNotCreated,
  recordOpen,
  refusesAccount,
  save,
} from "./linkAtCashfree";

/**
 * Creates, cancels and checks payment links for the signed-in staff member. Convex decides who may
 * and writes down every step; this is the only place that talks to Cashfree about links. The
 * customer's phone and email pass through to Cashfree and are never logged or put in an answer.
 */

const MESSAGES = {
  busy: "Cashfree is busy and has not confirmed a link. Wait a minute, then press the button again. It will not make a second one.",
  forbidden: "You do not have access to payment links for this invoice.",
  invalid: "Check the payment link details and try again.",
  noAnswer:
    "Cashfree did not answer, so we do not know yet if the link was made. Press the button again: it will not make a second one. Or press Check status on the link below.",
  notConfigured: "Payment links are not set up on this site yet. Nothing was sent.",
  signedOut: "Sign in again to use payment links.",
  stillOpen:
    "The link has expired, but Cashfree still shows it open and not paid. Press Cancel link on it to close it.",
  unavailable: "Payment links are unavailable right now. Try again shortly.",
  unknownLink:
    "Cashfree does not know this link, so do not send it again. It may belong to another Cashfree account, where the customer could still pay it. Press Check status again after it expires, and it is closed here.",
} as const;

/** Cashfree has acted or answered, but we could not write that down. */
const NOT_SAVED = {
  cancel:
    "The link may already be cancelled at Cashfree, but that could not be saved here. Press Cancel link again.",
  check: "Cashfree answered, but that could not be saved here. Press Check status again.",
  create:
    "Cashfree may have made and sent this link, but that could not be saved here. Press the button again: it will not make a second one. Or press Check status on the link below.",
} as const satisfies Record<Operation, string>;

export interface PaymentLinkDeps {
  callCashfree?: (config: CashfreeConfig, input: Parameters<CashfreeCall>[0]) => Promise<JsonValue>;
  env?: NodeJS.ProcessEnv;
  read?: typeof fetchQuery;
  send?: typeof fetchMutation;
  tokenFor?: typeof fetchConvexTokenFromHeaders;
}

/** An answer to give the staff member instead of going on. */
class Stop extends Error {
  /** The form's request id is used up (see PaymentLinkResponse). */
  readonly newRequest: boolean;
  readonly status: number;

  constructor(status: number, message: string, { newRequest = false } = {}) {
    super(message);
    this.newRequest = newRequest;
    this.status = status;
  }
}

function respond(body: ClosedLinks | PaymentLinkResponse, status = 200) {
  return Response.json(body, { headers: { "Cache-Control": "no-store" }, status });
}

function stopFor<Thrown>(operation: Operation, error: Thrown) {
  if (error instanceof Stop) {
    return error;
  }
  if (error instanceof LinkNotSavedError) {
    return new Stop(502, NOT_SAVED[error.operation]);
  }
  if (error instanceof ConvexError) {
    const { data } = error;
    if (data === "FORBIDDEN") {
      return new Stop(403, MESSAGES.forbidden);
    }
    if (
      isJsonObject(data) &&
      data.kind === "payment_link_refused" &&
      isRuntimeString(data.message)
    ) {
      return new Stop(Number(data.status), data.message, { newRequest: data.newRequest === true });
    }
  }
  logFailure(operation, "failed", error);
  return new Stop(503, MESSAGES.unavailable);
}

/** Everything a request needs before any work: same site, configured server, signed-in caller. */
async function openSession(request: Request, deps: PaymentLinkDeps): Promise<LinkSession> {
  const env = deps.env ?? process.env;
  if (!isAllowedSiteOrigin(request)) {
    throw new Stop(403, MESSAGES.forbidden);
  }
  const config = readCashfreeConfig(env);
  const serverSecret = getPaymentMutationSecret(env);
  const url = env.NEXT_PUBLIC_CONVEX_URL?.trim();
  const webhookUrl = notifyUrl(env);
  if (!(config && serverSecret && url && webhookUrl)) {
    throw new Stop(503, MESSAGES.notConfigured);
  }
  const token = await (deps.tokenFor ?? fetchConvexTokenFromHeaders)(request.headers);
  if (!token) {
    throw new Stop(401, MESSAGES.signedOut);
  }
  const callCashfree =
    deps.callCashfree ?? ((settings, input) => cashfreeRequest(input, { config: settings }));
  return {
    call: ((input) => callCashfree(config, input)) satisfies CashfreeCall,
    read: deps.read ?? fetchQuery,
    send: deps.send ?? fetchMutation,
    serverSecret,
    transport: { token, url },
    webhookUrl,
  };
}

/** For a link that is `failed` now, which is never sent again: the next press needs a new id. */
function refusedStop(error: CashfreeRequestError) {
  const newRequest = true;
  if (refusesAccount(error)) {
    return new Stop(
      503,
      "Cashfree did not accept this site's account settings, so no link was made. Tell an Admin.",
      { newRequest }
    );
  }
  return new Stop(
    400,
    "Cashfree did not accept these details, so no link was made. Check the phone, email and amount.",
    { newRequest }
  );
}

/** Cashfree refused this try, and nobody can say yet whether an earlier one made the link. */
function refusedAfterUnknown(error: CashfreeRequestError) {
  return refusesAccount(error)
    ? new Stop(
        503,
        "Cashfree did not accept this site's account settings. Tell an Admin. An earlier try may have made the link, so press Check status on it below once the settings are right."
      )
    : new Stop(
        502,
        "Cashfree did not accept these details, but an earlier try may have made the link. Press Check status on it below before you make another."
      );
}

/** What became of a link that asked for too much by the time Cashfree had made it. */
const OUTGROWN = {
  closed:
    "What this invoice still owes changed while the link was being made, so the link was closed and cannot be paid. Check the amount, then press the button again.",
  paid: "What this invoice still owes changed while the link was being made, but the customer had already paid the link. Press Check status on it below.",
  unknown:
    "What this invoice still owes changed while the link was being made, and Cashfree did not confirm that the link is closed. The customer may still be able to pay it. Press Cancel link on it below.",
} as const;

async function closeOutgrown(session: LinkSession, link: KnownLink) {
  const outcome = await closePage(session, link, { byStaff: true });
  return new Stop(409, OUTGROWN[outcome], { newRequest: outcome !== "unknown" });
}

async function create(session: LinkSession, request: Request) {
  const read = await readJsonBodyWithinLimit(request, PAYMENT_LINK_BODY_LIMIT_BYTES);
  const body = read.ok && "value" in read ? parsePaymentLinkRequest(read.value) : null;
  if (!body) {
    throw new Stop(400, MESSAGES.invalid);
  }
  const { send, serverSecret, transport } = session;
  const prepared = await send(api.crm.paymentLinks.prepare, { ...body, serverSecret }, transport);
  const link: KnownLink = {
    amountMinor: body.amountMinor,
    id: prepared.id,
    linkId: prepared.linkId,
  };
  if (prepared.status === "failed") {
    throw new Stop(409, "This link was not created. Press the button again to make a new one.", {
      newRequest: true,
    });
  }
  if (prepared.status !== "creating") {
    const { url } = prepared;
    if (
      prepared.status === "active" &&
      url &&
      (await save("create", link, () => recordOpen(session, link, url))).tooMuch
    ) {
      throw await closeOutgrown(session, link);
    }
    return { id: prepared.id, status: prepared.status, url: prepared.url };
  }

  const made = await makeLink(
    session,
    link,
    {
      customerEmail: prepared.customerEmail,
      customerName: body.customerName,
      customerPhone: prepared.customerPhone,
      expiresAt: prepared.expiresAt,
      purpose: body.purpose,
      sendEmail: body.sendEmail,
      sendSms: body.sendSms,
    },
    prepared.idempotencyKey
  );
  switch (made.kind) {
    case "made":
      if (made.tooMuch) {
        throw await closeOutgrown(session, link);
      }
      return { id: prepared.id, status: made.status, url: made.url };
    case "busy":
      throw new Stop(503, MESSAGES.busy);
    case "no_answer":
      throw new Stop(502, MESSAGES.noAnswer);
    case "refused":
      throw refusedStop(made.error);
    default:
      throw refusedAfterUnknown(made.error);
  }
}

async function loadLink(session: LinkSession, id: string) {
  return await session.read(
    api.crm.paymentLinks.getForStaffAction,
    { id, serverSecret: session.serverSecret },
    session.transport
  );
}

/** Money Cashfree reports here is only mentioned: it is recorded from signed notifications alone. */
function unrecordedPayment(
  cashfreePaidMinor: number,
  recordedMinor: number
): { finding?: PaymentLinkFinding; message?: string } {
  return cashfreePaidMinor > recordedMinor
    ? {
        finding: "paid",
        message: `Cashfree says INR ${minorToRupees(cashfreePaidMinor).toLocaleString("en-IN")} was paid on this link, but INR ${minorToRupees(recordedMinor).toLocaleString("en-IN")} is recorded here. It is added when Cashfree's payment notice arrives. If it has not arrived in an hour, ask an Admin to have Cashfree send the notice again. Do not add the payment yourself.`,
      }
    : {};
}

/** It cannot say whether staff added the payment already: only the invoice's own page knows its sums. */
const otherCurrencyMessage = ({ currency, leftMinor }: { currency: string; leftMinor: number }) =>
  leftMinor > 0
    ? `This link was paid in ${currency}, and only payments in rupees are added automatically. If Received does not include it yet, refund it in Cashfree or add its value in rupees to Received.`
    : `This link was paid in ${currency}, and all of it was refunded.`;

/** What a link that Cashfree does not know has become here. */
function missingMessage(status: PaymentLinkStatus) {
  switch (status) {
    case "active":
      return MESSAGES.unknownLink;
    case "creating":
      return "Cashfree has no such link yet. Check again in two minutes.";
    case "expired":
      return "Cashfree does not know this link. It has expired and no payment was recorded on it, so it is closed here. You can make a new one.";
    case "failed":
      return "Cashfree never made this link. You can make a new one.";
    default:
      return "Cashfree does not know this link. Nothing changed here.";
  }
}

async function check(session: LinkSession, id: string): Promise<PaymentLinkResponse> {
  const link = await loadLink(session, id);
  if (link.paidInOtherCurrency && (link.status === "active" || link.status === "creating")) {
    // Cashfree would only call it paid, and no notice still to come adds that to the invoice.
    return { message: otherCurrencyMessage(link.paidInOtherCurrency), status: link.status };
  }
  const lookup = await lookUpLink(session.call, link);
  if (lookup.kind === "no_answer") {
    throw new Stop(502, "Cashfree did not answer. Nothing changed here. Try again shortly.");
  }
  if (lookup.kind === "missing") {
    const status = await save("check", link, () => recordNotCreated(session, link, "not_found"));
    const message = missingMessage(status);
    return status === "active" ? { finding: "unknown", message, status } : { message, status };
  }
  const { status, tooMuch } = await save("check", link, () =>
    recordFound(session, link, lookup.link)
  );
  if (tooMuch && link.status === "creating") {
    // Only now is it known that Cashfree made it: a clean-up before this could not close it.
    throw await closeOutgrown(session, link);
  }
  if (status === "active" && lookup.link.paidMinor === 0 && link.expiresAt <= Date.now()) {
    return { message: MESSAGES.stillOpen, status };
  }
  return { ...unrecordedPayment(lookup.link.paidMinor, link.paidMinor), status };
}

function cannotCancel(status: PaymentLinkStatus) {
  switch (status) {
    case "creating":
      return "Cashfree has not confirmed this link yet. Press Check status on it first.";
    case "expired":
      return "This link has expired, so it can no longer be paid.";
    case "failed":
      return "This link was never created, so there is nothing to cancel.";
    default:
      return "This link has been paid, so it cannot be cancelled.";
  }
}

async function cancel(session: LinkSession, id: string) {
  const link = await loadLink(session, id);
  const recordCancelled = () =>
    save("cancel", link, () =>
      session.send(
        api.crm.paymentLinks.recordStatus,
        { byStaff: true, id: link.id, serverSecret: session.serverSecret, status: "cancelled" },
        session.transport
      )
    );
  if (link.status === "cancelled") {
    // An earlier press may have closed it without an answer: the log still has to name who did.
    return await recordCancelled();
  }
  if (link.status !== "active" || link.paidInOtherCurrency) {
    throw new Stop(409, cannotCancel(link.paidInOtherCurrency ? "paid" : link.status));
  }
  let cancelled: boolean;
  try {
    const reply = readCashfreeLink(await cancelLink(session.call, link.linkId), link);
    cancelled = reply?.status === "CANCELLED";
  } catch {
    cancelled = false;
  }
  if (cancelled) {
    return await recordCancelled();
  }
  const lookup = await lookUpLink(session.call, link);
  if (lookup.kind === "missing") {
    throw new Stop(409, MESSAGES.unknownLink);
  }
  if (lookup.kind === "no_answer") {
    throw new Stop(
      502,
      "Cashfree did not confirm it, so the link may still be open. Press Cancel link again."
    );
  }
  const { status } = await save("cancel", link, () =>
    recordFound(session, link, lookup.link, { byStaff: true })
  );
  if (status === "active") {
    throw new Stop(
      lookup.link.paidMinor > 0 ? 409 : 502,
      lookup.link.paidMinor > 0
        ? "Cashfree says this link has been paid, so it cannot be cancelled. Press Check status on it."
        : "Cashfree did not cancel the link. Try again shortly."
    );
  }
  return { status };
}

/** Ends the links that ask for too much since the caller changed the invoice's sums. */
async function closeOutdated(session: LinkSession, request: Request): Promise<ClosedLinks> {
  const read = await readJsonBodyWithinLimit(request, PAYMENT_LINK_BODY_LIMIT_BYTES);
  const body = read.ok && "value" in read ? read.value : null;
  if (!(isJsonObject(body) && isRuntimeString(body.invoiceId))) {
    throw new Stop(400, MESSAGES.invalid);
  }
  const { read: query, serverSecret, transport } = session;
  const links = await query(
    api.crm.paymentLinks.listOutdated,
    { invoiceId: body.invoiceId, serverSecret },
    transport
  );
  const outcomes = await Promise.all(
    links.map((link) =>
      // One that could not be closed or written down stays open here, where staff see it.
      closePage(session, link, { byStaff: true }).catch(() => "unknown" as const)
    )
  );
  const count = (wanted: string) => outcomes.filter((outcome) => outcome === wanted).length;
  return { closed: count("closed"), paid: count("paid"), stillOpen: count("unknown") };
}

async function answer(
  operation: Operation,
  request: Request,
  deps: PaymentLinkDeps,
  work: (session: LinkSession) => Promise<ClosedLinks | PaymentLinkResponse>
) {
  try {
    return respond(await work(await openSession(request, deps)));
  } catch (error) {
    const { message, newRequest, status } = stopFor(operation, error);
    return respond(newRequest ? { error: message, newRequest } : { error: message }, status);
  }
}

export async function handleCreatePaymentLink(request: Request, deps: PaymentLinkDeps = {}) {
  return await answer("create", request, deps, async (session) => await create(session, request));
}

export async function handleCheckPaymentLink(
  request: Request,
  id: string,
  deps: PaymentLinkDeps = {}
) {
  return await answer("check", request, deps, async (session) => await check(session, id));
}

export async function handleCancelPaymentLink(
  request: Request,
  id: string,
  deps: PaymentLinkDeps = {}
) {
  return await answer("cancel", request, deps, async (session) => await cancel(session, id));
}

/** POST { invoiceId }: after staff changed what an invoice asks for or has received. */
export async function handleCloseOutdatedLinks(request: Request, deps: PaymentLinkDeps = {}) {
  if (!readCashfreeConfig(deps.env ?? process.env)) {
    // Every save of an invoice asks this, also on a site that never had payment links.
    return respond({ closed: 0, paid: 0, stillOpen: 0 });
  }
  return await answer(
    "cancel",
    request,
    deps,
    async (session) => await closeOutdated(session, request)
  );
}
