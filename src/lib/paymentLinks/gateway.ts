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
  forbidden: "You do not have access to payment links for this invoice.",
  invalid: "Check the payment link details and try again.",
  noAnswer:
    "Cashfree did not answer, so the link may or may not exist. Use Check on the link before you make another.",
  notConfigured: "Payment links are not set up on this site yet. Nothing was sent.",
  signedOut: "Sign in again to use payment links.",
  unavailable: "Payment links are unavailable right now. Try again shortly.",
} as const;

export interface PaymentLinkDeps {
  callCashfree?: (config: CashfreeConfig, input: Parameters<CashfreeCall>[0]) => Promise<JsonValue>;
  env?: NodeJS.ProcessEnv;
  read?: typeof fetchQuery;
  send?: typeof fetchMutation;
  tokenFor?: typeof fetchConvexTokenFromHeaders;
}

/** An answer to give the staff member instead of going on. */
class Stop extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function respond(body: PaymentLinkResponse, status = 200) {
  return Response.json(body, { headers: { "Cache-Control": "no-store" }, status });
}

function stopFor<Thrown>(error: Thrown) {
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
      return new Stop(Number(data.status), data.message);
    }
  }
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

async function recordFound(
  session: Session,
  link: KnownLink,
  found: Extract<LinkLookup, { kind: "found" }>["link"]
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
      byStaff: false,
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
  reason: "not_found" | "refused"
) {
  const { status } = await send(
    api.crm.paymentLinks.recordCreateFailed,
    { id: link.id, reason, serverSecret },
    transport
  );
  return status;
}

function refusedMessage(error: CashfreeRequestError) {
  if (error.status === 401 || error.status === 403) {
    return new Stop(
      503,
      "Cashfree did not accept this site's account settings, so no link was made. Tell an Admin."
    );
  }
  if (error.status === 429) {
    return new Stop(503, "Cashfree is busy, so no link was made. Try again in a minute.");
  }
  return new Stop(
    400,
    "Cashfree did not accept these details, so no link was made. Check the phone, email and amount."
  );
}

/** An answer that proves Cashfree did not make a link for this request. */
const provesRefusal = (error: CashfreeRequestError) =>
  !error.uncertain && error.status !== undefined && error.status !== 408 && error.status !== 409;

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
    throw new Stop(409, "This link was not created. Open a new form to try again.");
  }
  if (prepared.status !== "creating") {
    return { id: prepared.id, status: prepared.status, url: prepared.url };
  }

  let refusal: CashfreeRequestError | null = null;
  let found: Extract<LinkLookup, { kind: "found" }>["link"] | null = null;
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
    refusal = error instanceof CashfreeRequestError && provesRefusal(error) ? error : null;
  }
  if (refusal && (await recordNotCreated(session, link, "refused")) === "failed") {
    throw refusedMessage(refusal);
  }
  if (!found) {
    // Cashfree may hold the link from this or an earlier attempt, so ask for it by our id.
    const lookup = await lookUpLink(session.call, link);
    if (lookup.kind !== "found") {
      throw new Stop(502, MESSAGES.noAnswer);
    }
    found = lookup.link;
  }
  const status = await recordFound(session, link, found);
  return { id: prepared.id, status, url: found.url };
}

async function loadLink(session: Session, id: string) {
  return await session.read(
    api.crm.paymentLinks.getForStaffAction,
    { id, serverSecret: session.serverSecret },
    session.transport
  );
}

/** Money Cashfree reports here is only mentioned: it is recorded from signed notifications alone. */
function unrecordedPayment(cashfreePaidMinor: number, recordedMinor: number) {
  return cashfreePaidMinor > recordedMinor
    ? {
        message: `Cashfree says INR ${minorToRupees(cashfreePaidMinor).toLocaleString("en-IN")} was paid on this link, but INR ${minorToRupees(recordedMinor).toLocaleString("en-IN")} is recorded here. It is added when Cashfree's payment notice arrives. If it has not arrived in an hour, tell an Admin.`,
      }
    : {};
}

async function check(session: Session, id: string) {
  const link = await loadLink(session, id);
  const lookup = await lookUpLink(session.call, link);
  if (lookup.kind === "no_answer") {
    throw new Stop(502, "Cashfree did not answer. Nothing changed here. Try again shortly.");
  }
  if (lookup.kind === "missing") {
    if (link.status !== "creating" && link.status !== "failed") {
      throw new Stop(502, "Cashfree does not know this link. Tell an Admin.");
    }
    const status = await recordNotCreated(session, link, "not_found");
    return {
      message:
        status === "failed"
          ? "Cashfree never made this link. You can make a new one."
          : "Cashfree has no such link yet. Check again in two minutes.",
      status,
    };
  }
  const status = await recordFound(session, link, lookup.link);
  return { ...unrecordedPayment(lookup.link.paidMinor, link.paidMinor), status };
}

function cannotCancel(status: PaymentLinkStatus) {
  switch (status) {
    case "creating":
      return "This link is still being created. Use Check first.";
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
  if (link.status === "cancelled") {
    return { status: link.status };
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
    const { status } = await session.send(
      api.crm.paymentLinks.recordStatus,
      { byStaff: true, id: link.id, serverSecret: session.serverSecret, status: "cancelled" },
      session.transport
    );
    return { status };
  }
  const lookup = await lookUpLink(session.call, link);
  if (lookup.kind !== "found") {
    throw new Stop(502, "Cashfree did not confirm it, so the link may still be open. Use Check.");
  }
  const status = await recordFound(session, link, lookup.link);
  if (status === "active") {
    throw new Stop(
      lookup.link.paidMinor > 0 ? 409 : 502,
      lookup.link.paidMinor > 0
        ? "Cashfree says this link has been paid, so it cannot be cancelled."
        : "Cashfree did not cancel the link. Try again shortly."
    );
  }
  return { status };
}

async function answer(
  request: Request,
  deps: PaymentLinkDeps,
  work: (session: Session) => Promise<PaymentLinkResponse>
) {
  try {
    return respond(await work(await openSession(request, deps)));
  } catch (error) {
    const stop = stopFor(error);
    return respond({ error: stop.message }, stop.status);
  }
}

export async function handleCreatePaymentLink(request: Request, deps: PaymentLinkDeps = {}) {
  return await answer(request, deps, async (session) => await create(session, request));
}

export async function handleCheckPaymentLink(
  request: Request,
  id: string,
  deps: PaymentLinkDeps = {}
) {
  return await answer(request, deps, async (session) => await check(session, id));
}

export async function handleCancelPaymentLink(
  request: Request,
  id: string,
  deps: PaymentLinkDeps = {}
) {
  return await answer(request, deps, async (session) => await cancel(session, id));
}
