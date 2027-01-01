import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { isJsonObject, type JsonObject, type JsonValue } from "@/lib/jsonValue";
import type { ClosedLinks, PaymentLinkFinding } from "@/lib/paymentLinks/contracts";
import { isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";
import { isPaymentLinkStatus } from "./paymentLinkPresentation";

/** The payment link routes, as the invoice drawer calls them. Nothing typed is kept or logged here. */

const ROUTE = "/api/portal/payment-links";

export interface NewPaymentLink {
  /** Rupees. */
  amount: number;
  /** The same for every try of one link, so a repeat never makes a second one. */
  clientRequestId: string;
  customerEmail?: string;
  customerName: string;
  customerPhone: string;
  expiresInDays: number;
  invoiceId: string;
  purpose: string;
  sendEmail: boolean;
  sendSms: boolean;
}

interface Refused {
  /** The server's own words, or null when no readable answer came. */
  message: string | null;
  /** The request id is used up: the next press needs a new one. */
  newRequest: boolean;
  ok: false;
  /** The answer's HTTP status, or null when none came. */
  status: number | null;
}

/** Nothing readable came back, so the server may or may not have done it. */
const NO_ANSWER: Refused = { message: null, newRequest: false, ok: false, status: null };

interface Answered {
  answer: JsonObject;
  ok: true;
  status: PaymentLinkStatus;
}

interface CreatedLink {
  id: string;
  ok: true;
  status: PaymentLinkStatus;
  url: string;
}

interface ChangedLink {
  /** What a check learned about a link that is still open here. */
  finding: PaymentLinkFinding | null;
  /** What the server adds to the status, or "". */
  message: string;
  ok: true;
  status: PaymentLinkStatus;
}

const textOf = (value: JsonValue) => (isRuntimeString(value) ? value.trim() : "");

/** The answer's body. {} for a page instead of an answer, such as a proxy's error page. */
async function readAnswer(response: Response): Promise<JsonObject> {
  try {
    const parsed: JsonValue = await response.json();
    return isJsonObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function post(path: string, body?: NewPaymentLink): Promise<Refused | Answered> {
  let response: Response;
  try {
    response = await fetch(path, {
      body: JSON.stringify(body ?? {}),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
  } catch {
    return NO_ANSWER;
  }
  const { ok, status } = response;
  const answer = await readAnswer(response);
  if (!ok) {
    return {
      message: textOf(answer.error) || null,
      newRequest: answer.newRequest === true,
      ok,
      status,
    };
  }
  return isPaymentLinkStatus(answer.status) ? { answer, ok, status: answer.status } : NO_ANSWER;
}

export async function createPaymentLink(link: NewPaymentLink): Promise<Refused | CreatedLink> {
  const reply = await post(ROUTE, link);
  if (!reply.ok) {
    return reply;
  }
  const id = textOf(reply.answer.id);
  return id ? { id, ok: true, status: reply.status, url: textOf(reply.answer.url) } : NO_ANSWER;
}

const findingOf = (value: JsonValue) => (value === "paid" || value === "unknown" ? value : null);

async function act(linkId: string, action: "cancel" | "check"): Promise<Refused | ChangedLink> {
  const reply = await post(`${ROUTE}/${encodeURIComponent(linkId)}/${action}`);
  return reply.ok
    ? {
        finding: findingOf(reply.answer.finding),
        message: textOf(reply.answer.message),
        ok: true,
        status: reply.status,
      }
    : reply;
}

export const cancelPaymentLink = (linkId: string) => act(linkId, "cancel");
export const checkPaymentLink = (linkId: string) => act(linkId, "check");

/** Ends the links that ask for too much since this invoice's sums changed. Null without an answer. */
export async function closeOutdatedLinks(invoiceId: string): Promise<ClosedLinks | null> {
  try {
    const response = await fetch(`${ROUTE}/outdated`, {
      body: JSON.stringify({ invoiceId }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    const { closed, paid, stillOpen } = await readAnswer(response);
    return response.ok &&
      isRuntimeNumber(closed) &&
      isRuntimeNumber(paid) &&
      isRuntimeNumber(stillOpen)
      ? { closed, paid, stillOpen }
      : null;
  } catch {
    return null;
  }
}

/** What to tell staff after that, or null when no link was concerned. */
export function closedLinksNews(
  outcome: ClosedLinks | null
): { act: boolean; text: string } | null {
  if (!outcome) {
    return {
      act: true,
      text: "The invoice is saved, but its payment links could not be checked. Open the invoice, and press Cancel link on any that asks for the old amount.",
    };
  }
  const { closed, paid, stillOpen } = outcome;
  if (stillOpen > 0) {
    return {
      act: true,
      text: "Cashfree did not confirm that an open payment link for the old amount is closed. Open the invoice and press Cancel link on it.",
    };
  }
  if (paid > 0) {
    return {
      act: true,
      text: "The customer has just paid on a payment link of this invoice. Rupees are added automatically, so do not add them yourself.",
    };
  }
  return closed > 0
    ? { act: false, text: "The open payment link for the old amount is closed." }
    : null;
}
