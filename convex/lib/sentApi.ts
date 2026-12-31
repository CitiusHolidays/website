import type { PhoneChannel } from "./phoneCountries";
import type { RuntimeValue } from "./runtimeValues";
import { parseJson, readField, readText } from "./sentJson";
import type { SentSettings, SentTemplateReference } from "./sentSettings";

/**
 * Sent.dm's API v3, as its published specification has it. Nothing here logs, and no answer carries
 * a number or a message back: only ids and Sent's own error codes.
 */

const SENT_API = "https://api.sent.dm/v3";
/** As in Sent's guide. Shorter than the time a worker gets before it counts as gone quiet. */
const SENT_TIMEOUT_MS = 30_000;
/** Whole seconds, 1 to 300: the only delays Sent's guide lets a paid message be retried after. */
const RETRY_SECONDS = /^[1-9]\d{0,2}$/;
const LONGEST_RETRY_SECONDS = 300;
const SENT_CODE = /^[A-Z][A-Z_]*_\d{3}$/;
const NON_DIGITS = /\D/g;

interface SentReply {
  payload: RuntimeValue;
  retryAfter: string | null;
  status: number;
}

/** The bodies this client sends. */
type SentRequestBody =
  | { default_channel?: PhoneChannel; opt_out?: boolean }
  | { phone_number: string }
  | {
      channel: [PhoneChannel];
      channels?: { whatsapp: [{ from: [string] }] };
      sandbox?: true;
      template: SentTemplateReference & { parameters: Record<string, string> };
      to: [string];
    };

/** Null when no answer came: the request may or may not have arrived. */
async function callSent(
  apiKey: string,
  request: { body?: SentRequestBody; idempotencyKey?: string; method: string; path: string }
): Promise<SentReply | null> {
  const headers = new Headers({ "Content-Type": "application/json", "x-api-key": apiKey });
  if (request.idempotencyKey) {
    headers.set("Idempotency-Key", request.idempotencyKey);
  }
  try {
    const response = await fetch(`${SENT_API}${request.path}`, {
      body: request.body ? JSON.stringify(request.body) : undefined,
      headers,
      method: request.method,
      redirect: "error",
      signal: AbortSignal.timeout(SENT_TIMEOUT_MS),
    });
    const reply = { retryAfter: response.headers.get("Retry-After"), status: response.status };
    if (response.status === 204) {
      return { ...reply, payload: null };
    }
    // An answer cut off half way still has its status.
    return { ...reply, payload: parseJson(await response.text().catch(() => "")) };
  } catch {
    return null;
  }
}

function errorCode({ payload, status }: SentReply) {
  const code = readText(readField(payload, "error"), "code");
  return code && SENT_CODE.test(code) ? code : `http_${status}`;
}

export type SentOutcome =
  | { kind: "accepted"; providerMessageId: string }
  /** Sent took nothing, and the same request would be refused again. */
  | { kind: "refused"; reason: string }
  /** Sent took nothing and asked to be tried again. */
  | { kind: "try_later"; reason: string; retryAfterMs: number }
  /** It may have gone out. It must not be sent again by itself. */
  | { kind: "unclear"; reason: string };

/**
 * The message id, from the success envelope (`error` is left out of it) for exactly the one message
 * asked for.
 */
function acceptedMessageId(payload: RuntimeValue, channel: PhoneChannel, to: string) {
  const recipients = readField(readField(payload, "data"), "recipients");
  if (
    readField(payload, "success") !== true ||
    !Array.isArray(recipients) ||
    recipients.length !== 1
  ) {
    return null;
  }
  const [recipient] = recipients;
  const sentTo = readText(recipient, "to")?.replace(NON_DIGITS, "");
  return readText(recipient, "channel") === channel && sentTo === to.replace(NON_DIGITS, "")
    ? readText(recipient, "message_id")
    : null;
}

/** Null when Sent named no delay we may wait out; such a message ends and staff see it. */
function retryDelay(retryAfter: string | null) {
  const seconds = RETRY_SECONDS.test(retryAfter ?? "") ? Number(retryAfter) : 0;
  return seconds > 0 && seconds <= LONGEST_RETRY_SECONDS ? seconds * 1000 : null;
}

/** Only these leave it open whether Sent took the message. Every other 4xx is a plain no. */
const UNCLEAR_REFUSALS = new Set([408, 409]);
/** The key was used before with other words, so an earlier attempt did get through. */
const KEY_ALREADY_USED = "CONFLICT_005";

export async function sendSentMessage(
  settings: SentSettings,
  message: {
    channel: PhoneChannel;
    idempotencyKey: string;
    parameters: Record<string, string>;
    to: string;
  }
): Promise<SentOutcome> {
  const { channel, to } = message;
  const reply = await callSent(settings.apiKey, {
    body: {
      // One channel only: each one named is another message, and another charge.
      channel: [channel],
      channels:
        channel === "whatsapp" && settings.senderNumber
          ? { whatsapp: [{ from: [settings.senderNumber] }] }
          : undefined,
      sandbox: settings.sandbox ? true : undefined,
      template: { ...settings.tripInviteTemplate, parameters: message.parameters },
      to: [to],
    },
    idempotencyKey: message.idempotencyKey,
    method: "POST",
    path: "/messages",
  });
  if (!reply) {
    return { kind: "unclear", reason: "no_answer" };
  }
  if (reply.status === 429) {
    const retryAfterMs = retryDelay(reply.retryAfter);
    const reason = errorCode(reply);
    return retryAfterMs === null
      ? { kind: "refused", reason }
      : { kind: "try_later", reason, retryAfterMs };
  }
  if (reply.status >= 200 && reply.status < 300) {
    const providerMessageId = acceptedMessageId(reply.payload, channel, to);
    return providerMessageId
      ? { kind: "accepted", providerMessageId }
      : { kind: "unclear", reason: "unreadable_answer" };
  }
  const reason = errorCode(reply);
  const refused =
    reply.status >= 400 &&
    reply.status < 500 &&
    !UNCLEAR_REFUSALS.has(reply.status) &&
    reason !== KEY_ALREADY_USED;
  return { kind: refused ? "refused" : "unclear", reason };
}

const contactId = (reply: SentReply | null) => readText(readField(reply?.payload, "data"), "id");

/** The id Sent keeps this number under now, after adding the number when it has none. */
export async function openSentContact(apiKey: string, phone: string) {
  const known = await findSentContact(apiKey, phone);
  if (known !== null) {
    return known;
  }
  const created = await callSent(apiKey, {
    body: { phone_number: phone },
    method: "POST",
    path: "/contacts",
  });
  // Made meanwhile, by a message on its way.
  return created?.status === 409 ? await findSentContact(apiKey, phone) : contactId(created);
}

/** Null when Sent has no such contact, undefined when it could not say. */
export async function findSentContact(apiKey: string, phone: string) {
  const reply = await callSent(apiKey, {
    method: "GET",
    path: `/contacts?phone=${encodeURIComponent(phone)}`,
  });
  if (reply?.status === 404) {
    return null;
  }
  const contacts = readField(readField(reply?.payload, "data"), "contacts");
  return (
    contactId(reply) ??
    (Array.isArray(contacts) && contacts.length === 1 ? readText(contacts[0], "id") : null) ??
    undefined
  );
}

/**
 * Tells Sent the channel and, when it is ours to say, whether the person stopped. `optedOut` is what
 * Sent then holds, or null when it did not take the change.
 */
export async function updateSentContact(
  apiKey: string,
  id: string,
  change: { channel: PhoneChannel; optOut?: boolean }
) {
  const patch = async (body: SentRequestBody) =>
    await callSent(apiKey, { body, method: "PATCH", path: `/contacts/${encodeURIComponent(id)}` });
  let reply = await patch({ default_channel: change.channel, opt_out: change.optOut });
  if (reply?.status === 400) {
    // Sent refuses a channel it has not found this number on. The stop must still get through.
    reply = await patch({ opt_out: change.optOut });
  }
  const optedOut = readField(readField(reply?.payload, "data"), "opt_out");
  return reply?.status === 200 ? { optedOut: optedOut === true } : null;
}

/** True once Sent says it is gone. */
export async function deleteSentContact(apiKey: string, id: string) {
  const reply = await callSent(apiKey, {
    body: {},
    method: "DELETE",
    path: `/contacts/${encodeURIComponent(id)}`,
  });
  return reply?.status === 204 || reply?.status === 200;
}
