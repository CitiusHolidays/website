import type { JsonValue } from "@/lib/jsonValue";
import {
  type OpenedPage,
  type PaymentStatus,
  type Refusal,
  readOpenedPage,
  readPaymentStatus,
  readRefusal,
} from "./paymentView";

const ROUTE = "/api/account/invoice-payments";

async function readBody(response: Response): Promise<JsonValue> {
  try {
    // SAFETY: a parsed JSON body is a JsonValue; every reader checks the fields it uses.
    return (await response.json()) as JsonValue;
  } catch {
    return null;
  }
}

export type PayAnswer = { kind: "page"; page: OpenedPage } | { kind: "refused"; refusal: Refusal };

/** Asks for the page to pay on. The same `requestId` is safe to send again after any failure. */
export async function askForPage(invoiceId: string, requestId: string): Promise<PayAnswer> {
  try {
    const response = await fetch(ROUTE, {
      body: JSON.stringify({ invoiceId, requestId }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const body = await readBody(response);
    const page = response.ok ? readOpenedPage(body) : null;
    return page ? { kind: "page", page } : { kind: "refused", refusal: readRefusal(body) };
  } catch {
    return { kind: "refused", refusal: readRefusal(null) };
  }
}

export type StatusAnswer =
  | { kind: "no_answer" }
  | { kind: "refused"; refusal: Refusal }
  | { kind: "status"; status: PaymentStatus };

/** Asks what became of a payment. A failure on the way says nothing about the payment. */
export async function askForStatus(paymentId: string): Promise<StatusAnswer> {
  try {
    const response = await fetch(`${ROUTE}/${encodeURIComponent(paymentId)}`, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    const body = await readBody(response);
    if (response.ok) {
      const status = readPaymentStatus(body);
      return status ? { kind: "status", status } : { kind: "no_answer" };
    }
    const refusal = readRefusal(body);
    return refusal.code === "signed_out" || refusal.code === "not_found"
      ? { kind: "refused", refusal }
      : { kind: "no_answer" };
  } catch {
    return { kind: "no_answer" };
  }
}

/** Saves the phone number the payment page needs. Returns what went wrong, or null. */
export async function savePhoneNumber(name: string, phoneNumber: string) {
  try {
    const response = await fetch("/api/profile", {
      body: JSON.stringify({ name, phoneNumber }),
      headers: { "content-type": "application/json" },
      method: "PUT",
    });
    return response.ok ? null : "Your number could not be saved. Please try again.";
  } catch {
    return "Your number could not be saved. Please try again.";
  }
}
