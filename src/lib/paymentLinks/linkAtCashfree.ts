import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import type { fetchMutation, fetchQuery } from "convex/nextjs";
import { resolveTrustedAppOrigin } from "@/lib/auth-server";
import { CashfreeRequestError } from "@/lib/cashfree/client";
import {
  type CashfreeCall,
  type CashfreeLinkRequest,
  cashfreeLinkBody,
  type LinkLookup,
  lookUpLink,
  readCashfreeLink,
} from "./cashfreeLink";

/**
 * Asking Cashfree for a link and writing down what became of it, for the staff routes (gateway)
 * and for a customer paying their own invoice (customerGateway). What to say is theirs.
 */

const WEBHOOK_PATH = "/api/webhooks/cashfree";

export type Operation = "cancel" | "check" | "create";

export interface LinkSession {
  call: CashfreeCall;
  read: typeof fetchQuery;
  send: typeof fetchMutation;
  serverSecret: string;
  transport: { token: string; url: string };
  webhookUrl: string;
}

/** One of our links, as Cashfree must know it. */
export interface KnownLink {
  amountMinor: number;
  id: Id<"paymentLinks">;
  linkId: string;
}

type FoundLink = Extract<LinkLookup, { kind: "found" }>["link"];

/** Cashfree has acted or answered, but we could not write that down. */
export class LinkNotSavedError extends Error {
  readonly operation: Operation;

  constructor(operation: Operation) {
    super(`Payment link ${operation} was not saved`);
    this.name = "LinkNotSavedError";
    this.operation = operation;
  }
}

/** The error's own message can repeat what was typed, so only its name is written down. */
export function logFailure<Thrown>(operation: Operation, what: string, error: Thrown) {
  const name = error instanceof Error ? error.name : "unknown error";
  console.error(`Payment link ${operation} ${what}: ${name}`);
}

/** Writes down what Cashfree did. If that fails, the caller must say that the link may have changed. */
export async function save<Saved>(
  operation: Operation,
  { linkId }: KnownLink,
  write: () => Promise<Saved>
): Promise<Saved> {
  return await write().catch((error) => {
    logFailure(operation, `not saved for ${linkId}`, error);
    throw new LinkNotSavedError(operation);
  });
}

/** This site's address for Cashfree's notices, or null when it could not reach us there. */
export function notifyUrl(env: NodeJS.ProcessEnv) {
  let origin: string;
  try {
    origin = resolveTrustedAppOrigin(env);
  } catch {
    return null;
  }
  // Cashfree notifies https addresses only, and without the notice no payment would be recorded.
  return origin.startsWith("https://") ? `${origin}${WEBHOOK_PATH}` : null;
}

/** Writes down that the page is there, and says whether it asks for too much by now. */
export async function recordOpen(
  { send, serverSecret, transport }: LinkSession,
  link: KnownLink,
  url: string
) {
  return await send(
    api.crm.paymentLinks.recordCreated,
    { id: link.id, serverSecret, url },
    transport
  );
}

export async function recordFound(
  session: LinkSession,
  link: KnownLink,
  found: FoundLink,
  /** The staff member asked for the cancelling, so the activity log names them. */
  { byStaff = false } = {}
): Promise<{ status: PaymentLinkStatus; tooMuch?: boolean }> {
  const { send, serverSecret, transport } = session;
  const created = await recordOpen(session, link, found.url);
  if (found.status !== "CANCELLED" && found.status !== "EXPIRED") {
    return created;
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
  return { status: closed.status };
}

export async function recordNotCreated(
  { send, serverSecret, transport }: LinkSession,
  link: KnownLink,
  reason: "busy" | "not_found" | "refused" | "refused_and_not_found"
): Promise<PaymentLinkStatus> {
  const { status } = await send(
    api.crm.paymentLinks.recordCreateFailed,
    { id: link.id, reason, serverSecret },
    transport
  );
  return status;
}

/** The refusal is about this site's keys, not about the link asked for. */
export const refusesAccount = ({ status }: CashfreeRequestError) =>
  status === 401 || status === 403;

/** Statuses that say nothing about the details: the same request may still go through. */
const UNSETTLED_STATUSES = new Set<number | undefined>([undefined, 408, 409, 429]);

/** An answer that proves Cashfree did not make, and will not make, a link for this request. */
const provesRefusal = (error: CashfreeRequestError) =>
  !(error.uncertain || UNSETTLED_STATUSES.has(error.status));

export type MadeLink =
  /** Too busy to read the request. Nothing was made, and the same request can be sent again. */
  | { kind: "busy" }
  /** With `tooMuch` the invoice changed meanwhile: close it, and give it to nobody. */
  | { kind: "made"; status: PaymentLinkStatus; tooMuch?: boolean; url: string }
  /** It may or may not exist. The same request can be sent again. */
  | { kind: "no_answer" }
  /** The link is `failed` and is never sent again. */
  | { error: CashfreeRequestError; kind: "refused" }
  /** This try was refused, and nobody can say yet whether an earlier one made the link. */
  | { error: CashfreeRequestError; kind: "refused_after_unknown" };

/** What it means that Cashfree's answer brought no link and asking for it found none. */
async function noLink(
  session: LinkSession,
  link: KnownLink,
  lookup: Exclude<LinkLookup, { kind: "found" }>,
  { busy, refusal }: { busy: boolean; refusal: CashfreeRequestError | null }
): Promise<MadeLink> {
  if (refusal) {
    // Refused details are refused for every try. Refused account settings say nothing about an
    // earlier try, which Cashfree may still be working on: that row waits out its time.
    const reason = refusesAccount(refusal) ? "not_found" : "refused_and_not_found";
    const status =
      lookup.kind === "missing"
        ? await save("create", link, () => recordNotCreated(session, link, reason))
        : null;
    return { error: refusal, kind: status === "failed" ? "refused" : "refused_after_unknown" };
  }
  if (!busy) {
    return { kind: "no_answer" };
  }
  // If this is not written down, a later refusal only takes one more look at Cashfree.
  await recordNotCreated(session, link, "busy").catch((error) =>
    logFailure("create", `not saved for ${link.linkId}`, error)
  );
  return { kind: "busy" };
}

/** Asks Cashfree for a link that is written down as `creating`, and writes down what came of it. */
export async function makeLink(
  session: LinkSession,
  link: KnownLink,
  request: Omit<CashfreeLinkRequest, "amountMinor" | "linkId" | "notifyUrl">,
  idempotencyKey: string
): Promise<MadeLink> {
  const { amountMinor, linkId } = link;
  let busy = false;
  let refusal: CashfreeRequestError | null = null;
  let found: FoundLink | null = null;
  try {
    found = readCashfreeLink(
      await session.call({
        body: cashfreeLinkBody({
          ...request,
          amountMinor,
          linkId,
          notifyUrl: session.webhookUrl,
        }),
        idempotencyKey,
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
    return { error: refusal, kind: "refused" };
  }
  if (!found) {
    // Cashfree may hold the link from this or an earlier attempt, so ask for it by our id.
    const lookup = await lookUpLink(session.call, link);
    if (lookup.kind !== "found") {
      return await noLink(session, link, lookup, { busy, refusal });
    }
    found = lookup.link;
  }
  const made = found;
  const saved = await save("create", link, () => recordFound(session, link, made));
  return { ...saved, kind: "made", url: made.url };
}
