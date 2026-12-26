import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { fetchMutation, fetchQuery } from "convex/nextjs";
import { ConvexError } from "convex/values";
import { fetchConvexTokenFromHeaders, resolveTrustedAppOrigin } from "@/lib/auth-server";
import {
  type CashfreeConfig,
  CashfreeRequestError,
  cashfreeRequest,
  readCashfreeConfig,
} from "@/lib/cashfree/client";
import { minorToRupees } from "@/lib/cashfree/money";
import { isAllowedSiteOrigin } from "@/lib/contact/spam-guard";
import { readJsonBodyWithinLimit } from "@/lib/http/readJsonBody";
import { isJsonObject, type JsonValue } from "@/lib/jsonValue";
import { getPaymentMutationSecret } from "@/lib/paymentVerification";
import { isRuntimeString } from "@/lib/runtimeValues";
import {
  type CashfreeCall,
  cancelLink,
  cashfreeLinkBody,
  type LinkLookup,
  lookUpLink,
  readCashfreeLink,
} from "./cashfreeLink";
import {
  PAYMENT_LINK_BODY_LIMIT_BYTES,
  type PaymentLinkFinding,
  type PaymentLinkResponse,
  parsePaymentLinkRequest,
} from "./contracts";

/**
 * Creates, cancels and checks payment links for the signed-in staff member. Convex decides who may
 * and writes down every step; this is the only place that talks to Cashfree about links. The
 * customer's phone and email pass through to Cashfree and are never logged or put in an answer.
 */

const WEBHOOK_PATH = "/api/webhooks/cashfree";

const MESSAGES = {
  busy: "Cashfree is busy and has not confirmed a link. Wait a minute, then press the button again. It will not make a second one.",
  forbidden: "You do not have access to payment links for this invoice.",
  invalid: "Check the payment link details and try again.",
  noAnswer:
    "Cashfree did not answer, so the link may or may not exist. Press the button again: it will not make a second one. Or press Check status on the link below.",
  notConfigured: "Payment links are not set up on this site yet. Nothing was sent.",
  signedOut: "Sign in again to use payment links.",
  stillOpen:
    "The link has expired, but Cashfree still shows it open and not paid. Press Cancel link on it to close it.",
  unavailable: "Payment links are unavailable right now. Try again shortly.",
  unknownLink:
    "Cashfree does not know this link, so do not send it again. It may belong to another Cashfree account, where the customer could still pay it. Press Check status again after it expires, and it is closed here.",
} as const;

type Operation = "cancel" | "check" | "create";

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

/** The error's own message can repeat what was typed, so only its name is written down. */
function logFailure<Thrown>(operation: Operation, what: string, error: Thrown) {
  const name = error instanceof Error ? error.name : "unknown error";
  console.error(`Payment link ${operation} ${what}: ${name}`);
}

/** Writes down what Cashfree did. If that fails, staff hear that the link may have changed. */
async function save<Saved>(
  operation: Operation,
  { linkId }: KnownLink,
  write: () => Promise<Saved>
): Promise<Saved> {
  return await write().catch((error) => {
    logFailure(operation, `not saved for ${linkId}`, error);
    throw new Stop(502, NOT_SAVED[operation]);
  });
}

function respond(body: PaymentLinkResponse, status = 200) {
  return Response.json(body, { headers: { "Cache-Control": "no-store" }, status });
}

function stopFor<Thrown>(operation: Operation, error: Thrown) {
  if (error instanceof Stop) {
    return error;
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

function notifyUrl(env: NodeJS.ProcessEnv) {
  let origin: string;
  try {
    origin = resolveTrustedAppOrigin(env);
  } catch {
    return null;
  }
  // Cashfree notifies https addresses only, and without the notice no payment would be recorded.
  return origin.startsWith("https://") ? `${origin}${WEBHOOK_PATH}` : null;
}

/** Everything a request needs before any work: same site, configured server, signed-in caller. */
async function openSession(request: Request, deps: PaymentLinkDeps) {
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

type Session = Awaited<ReturnType<typeof openSession>>;

/** One of our links, as Cashfree must know it. */
interface KnownLink {
  amountMinor: number;
  id: Id<"paymentLinks">;
  linkId: string;
}

type FoundLink = Extract<LinkLookup, { kind: "found" }>["link"];

async function recordFound(
  session: Session,
  link: KnownLink,
  found: FoundLink,
  /** The staff member asked for the cancelling, so the activity log names them. */
  { byStaff = false } = {}
) {
  const { send, serverSecret, transport } = session;
  const created = await send(
    api.crm.paymentLinks.recordCreated,
    { id: link.id, serverSecret, url: found.url },
    transport
  );
  if (found.status !== "CANCELLED" && found.status !== "EXPIRED") {
    return created.status;
  }
  const closed = await send(
    api.crm.paymentLinks.recordStatus,
    {
      byStaff,
      id: link.id,
      serverSecret,
      status: found.status === "CANCELLED" ? "cancelled" : "expired",
    },
    transport
  );
  return closed.status;
}

async function recordNotCreated(
  { send, serverSecret, transport }: Session,
  link: KnownLink,
  reason: "busy" | "not_found" | "refused" | "refused_and_not_found"
) {
  const { status } = await send(
    api.crm.paymentLinks.recordCreateFailed,
    { id: link.id, reason, serverSecret },
    transport
  );
  return status;
}

/** The refusal is about this site's keys, not about the link asked for. */
const refusesAccount = ({ status }: CashfreeRequestError) => status === 401 || status === 403;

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

/** Statuses that say nothing about the details: the same request may still go through. */
const UNSETTLED_STATUSES = new Set<number | undefined>([undefined, 408, 409, 429]);

/** An answer that proves Cashfree did not make, and will not make, a link for this request. */
const provesRefusal = (error: CashfreeRequestError) =>
  !(error.uncertain || UNSETTLED_STATUSES.has(error.status));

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

/** What to tell staff when Cashfree's answer brought no link and asking for it found none. */
async function noLinkStop(
  session: Session,
  link: KnownLink,
  lookup: Exclude<LinkLookup, { kind: "found" }>,
  { busy, refusal }: { busy: boolean; refusal: CashfreeRequestError | null }
) {
  if (refusal) {
    // Refused details are refused for every try. Refused account settings say nothing about an
    // earlier try, which Cashfree may still be working on: that row waits out its time.
    const reason = refusesAccount(refusal) ? "not_found" : "refused_and_not_found";
    const status =
      lookup.kind === "missing"
        ? await save("create", link, () => recordNotCreated(session, link, reason))
        : null;
    return status === "failed" ? refusedStop(refusal) : refusedAfterUnknown(refusal);
  }
  if (!busy) {
    return new Stop(502, MESSAGES.noAnswer);
  }
  // If this is not written down, a later refusal only takes one more look at Cashfree.
  await recordNotCreated(session, link, "busy").catch((error) =>
    logFailure("create", `not saved for ${link.linkId}`, error)
  );
  return new Stop(503, MESSAGES.busy);
}

async function create(session: Session, request: Request) {
  const read = await readJsonBodyWithinLimit(request, PAYMENT_LINK_BODY_LIMIT_BYTES);
  const body = read.ok && "value" in read ? parsePaymentLinkRequest(read.value) : null;
  if (!body) {
    throw new Stop(400, MESSAGES.invalid);
  }
  const { send, serverSecret, transport, webhookUrl } = session;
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
    return { id: prepared.id, status: prepared.status, url: prepared.url };
  }

  let busy = false;
  let refusal: CashfreeRequestError | null = null;
  let found: FoundLink | null = null;
  try {
    found = readCashfreeLink(
      await session.call({
        body: cashfreeLinkBody({
          amountMinor: body.amountMinor,
          customerEmail: prepared.customerEmail,
          customerName: body.customerName,
          customerPhone: prepared.customerPhone,
          expiresAt: prepared.expiresAt,
          linkId: prepared.linkId,
          notifyUrl: webhookUrl,
          purpose: body.purpose,
          sendEmail: body.sendEmail,
          sendSms: body.sendSms,
        }),
        idempotencyKey: prepared.idempotencyKey,
        method: "POST",
        path: "/links",
      }),
      link
    );
  } catch (error) {
    if (error instanceof CashfreeRequestError) {
      busy = error.status === 429;
      refusal = provesRefusal(error) ? error : null;
    }
  }
  const given =
    refusal && (await save("create", link, () => recordNotCreated(session, link, "refused")));
  if (refusal && given === "failed") {
    throw refusedStop(refusal);
  }
  if (!found) {
    // Cashfree may hold the link from this or an earlier attempt, so ask for it by our id.
    const lookup = await lookUpLink(session.call, link);
    if (lookup.kind !== "found") {
      throw await noLinkStop(session, link, lookup, { busy, refusal });
    }
    found = lookup.link;
  }
  const made = found;
  const status = await save("create", link, () => recordFound(session, link, made));
  return { id: prepared.id, status, url: made.url };
}

async function loadLink(session: Session, id: string) {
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
        message: `Cashfree says INR ${minorToRupees(cashfreePaidMinor).toLocaleString("en-IN")} was paid on this link, but INR ${minorToRupees(recordedMinor).toLocaleString("en-IN")} is recorded here. It is added when Cashfree's payment notice arrives. If it has not arrived in an hour, ask an Admin to have Cashfree send the notice again. Do not type the payment in.`,
      }
    : {};
}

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

async function check(session: Session, id: string): Promise<PaymentLinkResponse> {
  const link = await loadLink(session, id);
  const lookup = await lookUpLink(session.call, link);
  if (lookup.kind === "no_answer") {
    throw new Stop(502, "Cashfree did not answer. Nothing changed here. Try again shortly.");
  }
  if (lookup.kind === "missing") {
    const status = await save("check", link, () => recordNotCreated(session, link, "not_found"));
    const message = missingMessage(status);
    return status === "active" ? { finding: "unknown", message, status } : { message, status };
  }
  const status = await save("check", link, () => recordFound(session, link, lookup.link));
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

async function cancel(session: Session, id: string) {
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
  if (link.status !== "active") {
    throw new Stop(409, cannotCancel(link.status));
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
  const status = await save("cancel", link, () =>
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

async function answer(
  operation: Operation,
  request: Request,
  deps: PaymentLinkDeps,
  work: (session: Session) => Promise<PaymentLinkResponse>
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
