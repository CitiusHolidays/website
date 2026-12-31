import { isRuntimeString } from "../convex/lib/runtimeValues";

/**
 * Sent.dm as its published specification describes it, for tests: messages, contacts and signed
 * webhooks. Nothing leaves the test. Answers can be refused, late or lost on request.
 */

export const SENT_TEST_SECRET = "whsec_abcdef1234567890";

/** How the next message request is answered. A lost one still reached Sent. */
export type SentAnswer =
  | "lost"
  | "ok"
  | "unreadable"
  | { code?: string; retryAfter?: number; status: number };

interface FakeMessage {
  channel: string;
  id: string;
  key: string;
  /** Sent held a stop when it took this, so it will not deliver it. */
  optedOut: boolean;
  parameters: Record<string, string>;
  sandbox: boolean;
  template: Record<string, string>;
  to: string;
}

interface FakeContact {
  channel?: string;
  id: string;
  optOut: boolean;
  phone: string;
}

interface MessageBody {
  channel: string[];
  channels?: Record<string, { from: string[] }[]>;
  sandbox?: boolean;
  template: { id?: string; parameters: Record<string, string>; slug?: string };
  to: string[];
}

interface ContactBody {
  default_channel?: string;
  opt_out?: boolean;
  phone_number?: string;
}

const uuid = (kind: number, count: number) =>
  `${String(kind).repeat(8)}-0000-4000-8000-${String(count).padStart(12, "0")}`;
type SuccessData =
  | { contacts: ShownContact[]; pagination: Record<string, never> }
  | {
      recipients: { body: null; channel: string; message_id: string; to: string }[];
      status: string;
      template_id: string;
      template_name: string;
    }
  | ShownContact;
interface ShownContact {
  default_channel?: string;
  id: string;
  opt_out: boolean;
}

/** Sent stamps whole seconds. */
const stamp = (at: number) => `${new Date(at).toISOString().slice(0, 19)}Z`;
const meta = { request_id: "req_test", timestamp: "2026-12-01T06:00:00Z", version: "v3" };
const success = (data: SuccessData, status = 200) =>
  Response.json({ data, meta, success: true }, { status });
const refusal = (status: number, code: string, headers?: Record<string, string>) =>
  Response.json(
    { error: { code, message: "refused" }, meta, status, success: false },
    { headers, status }
  );

export function fakeSent() {
  let contactsMade = 0;
  const answers: SentAnswer[] = [];
  const contacts = new Map<string, FakeContact>();
  /** Every message request that reached Sent, also the refused ones. */
  const requests: (MessageBody & { apiKey: string; key: string })[] = [];
  /** What Sent took and would deliver. */
  const messages: FakeMessage[] = [];

  const contactFor = (phone: string) => {
    const known = [...contacts.values()].find((entry) => entry.phone === phone);
    if (known) {
      return known;
    }
    contactsMade += 1;
    const one = { id: uuid(2, contactsMade), optOut: false, phone };
    contacts.set(one.id, one);
    return one;
  };
  const shown = (one: FakeContact) => ({
    default_channel: one.channel,
    format_e164: one.phone,
    id: one.id,
    opt_out: one.optOut,
    phone_number: one.phone.slice(1),
  });

  function takeMessage(body: MessageBody, headers: Headers) {
    const key = headers.get("Idempotency-Key") ?? "";
    requests.push({ ...body, apiKey: headers.get("x-api-key") ?? "", key });
    const next = answers.shift() ?? "ok";
    if (!isRuntimeString(next)) {
      return refusal(
        next.status,
        next.code ?? "INTERNAL_001",
        next.retryAfter ? { "Retry-After": String(next.retryAfter) } : undefined
      );
    }
    const [to] = body.to;
    const { parameters, ...template } = body.template;
    const recipients = body.channel.map((channel) => {
      const message = {
        channel,
        id: uuid(1, messages.length + 1),
        key,
        optedOut: [...contacts.values()].some((entry) => entry.phone === to && entry.optOut),
        parameters,
        sandbox: body.sandbox === true,
        template,
        to,
      };
      messages.push(message);
      if (!message.sandbox) {
        contactFor(to);
      }
      return { body: null, channel, message_id: message.id, to: to.slice(1) };
    });
    if (next === "lost") {
      throw new DOMException("timed out", "TimeoutError");
    }
    return next === "unreadable"
      ? new Response("<html>", { status: 202 })
      : success({ recipients, status: "QUEUED", template_id: uuid(3, 1), template_name: "" }, 202);
  }

  function answerContacts(method: string, url: URL, body: ContactBody) {
    if (method === "POST") {
      const phone = body.phone_number ?? "";
      const known = [...contacts.values()].some((one) => one.phone === phone);
      return known ? refusal(409, "RESOURCE_007") : success(shown(contactFor(phone)), 201);
    }
    if (method === "GET") {
      const phone = url.searchParams.get("phone");
      const found = [...contacts.values()].filter((one) => one.phone === phone);
      return found.length > 0
        ? success({ contacts: found.map(shown), pagination: {} })
        : refusal(404, "RESOURCE_001");
    }
    const contact = contacts.get(url.pathname.slice("/v3/contacts/".length));
    if (!contact) {
      return refusal(404, "RESOURCE_001");
    }
    if (method === "DELETE") {
      contacts.delete(contact.id);
      return new Response(null, { status: 204 });
    }
    contact.channel = body.default_channel ?? contact.channel;
    contact.optOut = body.opt_out ?? contact.optOut;
    return success(shown(contact));
  }

  /** Null when the request is not for Sent. */
  function answerRequest(url: string, init: RequestInit): Response | null {
    const target = new URL(url);
    if (target.origin !== "https://api.sent.dm") {
      return null;
    }
    const body = init.body ? JSON.parse(String(init.body)) : {};
    return target.pathname === "/v3/messages"
      ? takeMessage(body, new Headers(init.headers))
      : answerContacts(init.method ?? "GET", target, body);
  }

  return { answer: answerRequest, answers, contacts, messages, requests };
}

export type FakeSent = ReturnType<typeof fakeSent>;

export type SentTestEvent = ReturnType<typeof sentContactEvent | typeof sentMessageEvent>;

async function signature(secret: string, content: string) {
  const bytes = Uint8Array.from(atob(secret.slice("whsec_".length)), (one) => one.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "raw",
    bytes,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(content));
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(signed)))}`;
}

/** A request as Sent signs it. */
export async function sentWebhookRequest(
  event: SentTestEvent,
  { id, secret = SENT_TEST_SECRET, at = Date.now() }: { at?: number; id: string; secret?: string }
): Promise<RequestInit & { headers: Record<string, string>; body: string }> {
  const body = JSON.stringify(event);
  const timestamp = String(Math.floor(at / 1000));
  return {
    body,
    headers: {
      "webhook-id": id,
      "webhook-signature": await signature(secret, `${id}.${timestamp}.${body}`),
      "webhook-timestamp": timestamp,
    },
    method: "POST",
  };
}

export const sentMessageEvent = (
  messageId: string,
  status: string,
  at: number,
  reason?: string
) => ({
  event: `message.${status.toLowerCase()}`,
  field: "message",
  payload: {
    account_id: uuid(7, 1),
    body: "synthetic words",
    channel: "whatsapp",
    message_id: messageId,
    message_status: status,
    outbound_number: "+919999900001",
    reason_code: reason,
    updated_at: stamp(at),
  },
  timestamp: stamp(at),
});

export const sentContactEvent = (
  kind: "opt_in" | "opt_out",
  from: string,
  at: number,
  channel = "whatsapp"
) => ({
  event: `contact.${kind}`,
  field: "contact",
  payload: {
    channel,
    contact_id: uuid(2, 1),
    from,
    opt_out: kind === "opt_out",
    source: "INBOUND_KEYWORD",
  },
  timestamp: stamp(at),
});
