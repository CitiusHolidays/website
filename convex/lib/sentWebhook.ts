import { type PhoneEventStatus, SENT_STATUSES } from "./phoneMessageState";
import type { RuntimeValue } from "./runtimeValues";
import { parseJson, readField, readText } from "./sentJson";

/** Reading what Sent.dm reports: Standard Webhooks signatures, then the two kinds of event we use. */

const SECRET_PREFIX = "whsec_";
const SIGNATURE_PREFIX = "v1,";
const UNIX_SECONDS = /^\d{10}$/;
const WHITESPACE = /\s+/;
const MAX_AGE_SECONDS = 300;

function fromBase64(value: string) {
  try {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

/** True when any of the signatures is ours over exactly these bytes, and the attempt is recent. */
export async function isSentSignature(
  secret: string,
  signed: { body: string; id: string; now: number; signature: string; timestamp: string }
) {
  const key = secret.startsWith(SECRET_PREFIX)
    ? fromBase64(secret.slice(SECRET_PREFIX.length))
    : null;
  if (!(key?.length && signed.id && UNIX_SECONDS.test(signed.timestamp))) {
    return false;
  }
  if (Math.abs(signed.now / 1000 - Number(signed.timestamp)) > MAX_AGE_SECONDS) {
    return false;
  }
  const hmac = await crypto.subtle.importKey("raw", key, { hash: "SHA-256", name: "HMAC" }, false, [
    "verify",
  ]);
  const content = new TextEncoder().encode(`${signed.id}.${signed.timestamp}.${signed.body}`);
  const answers = await Promise.all(
    signed.signature.split(WHITESPACE).map(async (one) => {
      const bytes = one.startsWith(SIGNATURE_PREFIX)
        ? fromBase64(one.slice(SIGNATURE_PREFIX.length))
        : null;
      return bytes ? await crypto.subtle.verify("HMAC", hmac, bytes, content) : false;
    })
  );
  return answers.includes(true);
}

export type SentEvent =
  | {
      at: number;
      kind: "message";
      providerMessageId: string;
      reasonCode?: string;
      status: PhoneEventStatus;
    }
  | { at: number; channel: string; kind: "agreed" | "stopped"; phone: string };

const CONTACT_EVENTS: ReadonlyMap<string, "agreed" | "stopped"> = new Map([
  ["contact.opt_in", "agreed"],
  ["contact.opt_out", "stopped"],
]);
const CODE = /^[A-Z][A-Z0-9_]{2,63}$/;

function messageEvent(payload: RuntimeValue): SentEvent | null {
  const providerMessageId = readText(payload, "message_id");
  const status = SENT_STATUSES.get(readText(payload, "message_status") ?? "");
  const reason = readText(payload, "reason_code");
  const at = Date.parse(readText(payload, "updated_at") ?? "");
  if (!(providerMessageId && status) || Number.isNaN(at)) {
    return null;
  }
  return {
    at,
    kind: "message",
    providerMessageId,
    reasonCode: reason && CODE.test(reason) ? reason : undefined,
    status,
  };
}

function contactEvent(envelope: RuntimeValue, payload: RuntimeValue): SentEvent | null {
  const kind = CONTACT_EVENTS.get(readText(envelope, "event") ?? "");
  const channel = readText(payload, "channel");
  const phone = readText(payload, "from");
  const at = Date.parse(readText(envelope, "timestamp") ?? "");
  return kind && channel && phone && !Number.isNaN(at) ? { at, channel, kind, phone } : null;
}

/** Null for an event we do not use, or one that says nothing usable. */
export function readSentEvent(body: string): SentEvent | null {
  const envelope = parseJson(body);
  const payload = readField(envelope, "payload");
  switch (readText(envelope, "field")) {
    case "contact":
      return contactEvent(envelope, payload);
    case "message":
      return messageEvent(payload);
    default:
      return null;
  }
}
