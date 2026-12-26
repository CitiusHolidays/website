import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { isJsonObject, type JsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeString } from "@/lib/runtimeValues";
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
  ok: false;
  /** The answer's HTTP status, or null when none came. */
  status: number | null;
}

type LinkAnswer = Refused | { message: string; ok: true; status: PaymentLinkStatus };
type CreateAnswer = Refused | { id: string; ok: true; status: PaymentLinkStatus; url: string };

const textOf = (value: JsonValue) => (isRuntimeString(value) ? value.trim() : "");

async function post(path: string, body?: NewPaymentLink) {
  let response: Response;
  let answer: JsonObject = {};
  try {
    response = await fetch(path, {
      body: JSON.stringify(body ?? {}),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
  } catch {
    return { answer, refused: { message: null, ok: false, status: null } satisfies Refused };
  }
  try {
    const parsed: JsonValue = await response.json();
    answer = isJsonObject(parsed) ? parsed : {};
  } catch {
    // A page instead of an answer, such as a proxy's error page: treated as no answer below.
  }
  const { status } = response;
  return {
    answer,
    ok: response.ok,
    refused: { message: textOf(answer.error) || null, ok: false, status } satisfies Refused,
  };
}

export async function createPaymentLink(link: NewPaymentLink): Promise<CreateAnswer> {
  const { answer, ok, refused } = await post(ROUTE, link);
  const id = textOf(answer.id);
  return ok && id && isPaymentLinkStatus(answer.status)
    ? { id, ok: true, status: answer.status, url: textOf(answer.url) }
    : { ...refused, status: ok ? null : refused.status };
}

async function act(linkId: string, action: "cancel" | "check"): Promise<LinkAnswer> {
  const { answer, ok, refused } = await post(`${ROUTE}/${encodeURIComponent(linkId)}/${action}`);
  return ok && isPaymentLinkStatus(answer.status)
    ? { message: textOf(answer.message), ok: true, status: answer.status }
    : refused;
}

export const cancelPaymentLink = (linkId: string) => act(linkId, "cancel");
export const checkPaymentLink = (linkId: string) => act(linkId, "check");
