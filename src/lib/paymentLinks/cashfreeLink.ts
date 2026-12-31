import { CashfreeRequestError, type cashfreeRequest } from "@/lib/cashfree/client";
import { minorToRupees, rupeesToMinor } from "@/lib/cashfree/money";
import { isJsonObject, type JsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeString } from "@/lib/runtimeValues";

/** Cashfree's side of a payment link: what it is asked for, and what its answer means. */

export type CashfreeCall = (input: Parameters<typeof cashfreeRequest>[0]) => Promise<JsonValue>;

const LINK_STATUSES = ["ACTIVE", "PAID", "PARTIALLY_PAID", "EXPIRED", "CANCELLED"] as const;
/** The shortest customer name Cashfree documents. A shorter one is left out, not sent. */
const MIN_CUSTOMER_NAME_LENGTH = 3;

interface CashfreeLink {
  /** Everything Cashfree says was paid on the link. */
  paidMinor: number;
  status: (typeof LINK_STATUSES)[number];
  url: string;
}

function isHttpsUrl(value: string) {
  return URL.canParse(value) && new URL(value).protocol === "https:";
}

/** Null unless the reply is about this very link, for this amount in rupees. */
export function readCashfreeLink(
  reply: JsonValue,
  expected: { amountMinor: number; linkId: string }
): CashfreeLink | null {
  if (!isJsonObject(reply)) {
    return null;
  }
  const status = LINK_STATUSES.find((known) => known === reply.link_status);
  const paidMinor = rupeesToMinor(reply.link_amount_paid ?? 0);
  const url = reply.link_url;
  return reply.link_id === expected.linkId &&
    reply.link_currency === "INR" &&
    rupeesToMinor(reply.link_amount) === expected.amountMinor &&
    status &&
    paidMinor !== null &&
    isRuntimeString(url) &&
    isHttpsUrl(url)
    ? { paidMinor, status, url }
    : null;
}

export type LinkLookup =
  | { kind: "found"; link: CashfreeLink }
  | { kind: "missing" }
  | { kind: "no_answer" };

const linkPath = (linkId: string) => `/links/${encodeURIComponent(linkId)}`;

/** Asks Cashfree for the link by our own id. */
export async function lookUpLink(
  call: CashfreeCall,
  expected: { amountMinor: number; linkId: string }
): Promise<LinkLookup> {
  try {
    const link = readCashfreeLink(
      await call({ method: "GET", path: linkPath(expected.linkId) }),
      expected
    );
    return link ? { kind: "found", link } : { kind: "no_answer" };
  } catch (error) {
    return error instanceof CashfreeRequestError && error.status === 404
      ? { kind: "missing" }
      : { kind: "no_answer" };
  }
}

export async function cancelLink(call: CashfreeCall, linkId: string) {
  return await call({ method: "POST", path: `${linkPath(linkId)}/cancel` });
}

export interface CashfreeLinkRequest {
  amountMinor: number;
  customerEmail: string | null;
  customerName: string;
  customerPhone: string;
  expiresAt: number;
  linkId: string;
  notifyUrl: string;
  purpose: string;
  /** Where Cashfree sends the customer's browser afterwards. Links staff send have none. */
  returnUrl?: string;
  sendEmail: boolean;
  sendSms: boolean;
}

/** The same request always gives the same body, which its idempotency key depends on. */
export function cashfreeLinkBody(request: CashfreeLinkRequest): JsonObject {
  const customer: JsonObject = { customer_phone: request.customerPhone };
  if (request.customerName.length >= MIN_CUSTOMER_NAME_LENGTH) {
    customer.customer_name = request.customerName;
  }
  if (request.customerEmail) {
    customer.customer_email = request.customerEmail;
  }
  return {
    customer_details: customer,
    link_amount: minorToRupees(request.amountMinor),
    link_auto_reminders: false,
    link_currency: "INR",
    link_expiry_time: new Date(request.expiresAt).toISOString(),
    link_id: request.linkId,
    link_meta: request.returnUrl
      ? { notify_url: request.notifyUrl, return_url: request.returnUrl }
      : { notify_url: request.notifyUrl },
    link_notify: { send_email: request.sendEmail, send_sms: request.sendSms },
    link_partial_payments: false,
    link_purpose: request.purpose,
  };
}
