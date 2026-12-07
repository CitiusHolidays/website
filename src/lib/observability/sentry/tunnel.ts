import type { Event } from "@sentry/nextjs";
import { isJsonObject, type JsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";
import {
  fitEventToEnvelope,
  sanitizeEnvelopeHeaders,
  serializeEventEnvelope,
  utf8ByteLength,
} from "./envelope";
import { normalizeSentryDsn, type parseSentryDsn, SENTRY_MAX_EVENT_BYTES } from "./policy.mjs";

/**
 * Same-origin relay for browser Sentry envelopes, served at SENTRY_TUNNEL_PATH.
 *
 * The browser posts to this site instead of a Sentry ingest host, so the Content Security
 * Policy needs no third-party origin and ad blockers do not drop error reports. The relay is
 * not a pass-through: it parses the envelope, accepts only the browser DSN, keeps only one
 * error event, runs the shared scrubber on it again, and forwards a newly serialized envelope
 * of at most 16 KiB. Nothing from the visitor's request is added: no cookies, no IP address,
 * no referrer, no request headers.
 *
 * A browser DSN is public by design: anyone can read it from the page and post to Sentry
 * directly, so this relay is not an access control. Abuse is bounded by the project's rate
 * limits and spike protection in Sentry (see docs/ERROR_MONITORING_READINESS.md).
 */

/** The most the relay reads from a request; it forwards at most SENTRY_MAX_EVENT_BYTES. */
export const SENTRY_TUNNEL_MAX_BYTES = 65_536;
/** How long a client gets to deliver the whole body. */
const SENTRY_TUNNEL_BODY_TIMEOUT_MS = 5000;
const FORWARD_TIMEOUT_MS = 10_000;
const NEWLINE = 0x0a;
const DECIMAL = /^\d+$/;

type Fetch = (input: string, init: RequestInit) => Promise<Response>;
type SentryDsn = NonNullable<ReturnType<typeof parseSentryDsn>>;

export interface SentryTunnelDependencies {
  /** The parsed browser DSN; undefined turns the relay off. The server DSN is never relayed. */
  allowedDsn: SentryDsn | undefined;
  bodyTimeoutMs?: number;
  fetch: Fetch;
}

/** Sentry's back-off instructions, passed through so the browser SDK honours rate limits. */
const RATE_LIMIT_HEADERS = ["retry-after", "x-sentry-rate-limits"];

function status(code: number, upstream?: Headers) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const name of RATE_LIMIT_HEADERS) {
    const value = upstream?.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  return new Response(null, { headers, status: code });
}

type BodyRead = { bytes: Uint8Array; kind: "complete" } | { kind: "incomplete" | "too-large" };

/**
 * Reads the body, stopping as soon as it passes `maxBytes` whatever Content-Length said (or
 * when there is none), and giving up when the client has not finished within `timeoutMs`.
 */
async function readCappedBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number
): Promise<BodyRead> {
  if (!request.body) {
    return { bytes: new Uint8Array(), kind: "complete" };
  }
  let total = 0;
  const capped = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          controller.error(new RangeError("Sentry envelope exceeds the tunnel size cap"));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
    { signal: AbortSignal.timeout(timeoutMs) }
  );
  try {
    return { bytes: new Uint8Array(await new Response(capped).arrayBuffer()), kind: "complete" };
  } catch {
    return { kind: total > maxBytes ? "too-large" : "incomplete" };
  }
}

function parseJson(bytes: Uint8Array): JsonValue {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** Reads an envelope's newline-delimited parts and length-prefixed payloads. */
class EnvelopeReader {
  private offset = 0;
  private readonly body: Uint8Array;

  constructor(body: Uint8Array) {
    this.body = body;
  }

  get done() {
    return this.offset >= this.body.length;
  }

  line() {
    const end = this.body.indexOf(NEWLINE, this.offset);
    const stop = end === -1 ? this.body.length : end;
    const line = this.body.subarray(this.offset, stop);
    this.offset = stop + 1;
    return line;
  }

  bytes(length: number) {
    if (!(Number.isInteger(length) && length >= 0 && this.offset + length <= this.body.length)) {
      return null;
    }
    const bytes = this.body.subarray(this.offset, this.offset + length);
    this.offset += length;
    if (this.body[this.offset] === NEWLINE) {
      this.offset += 1;
    }
    return bytes;
  }
}

interface ParsedEnvelope {
  event: JsonObject | undefined;
  headers: JsonObject;
}

/** One item: its type and payload, or null when the item is malformed. */
function readItem(reader: EnvelopeReader) {
  const itemHeader = parseJson(reader.line());
  if (!(isJsonObject(itemHeader) && isRuntimeString(itemHeader.type))) {
    return null;
  }
  const { length } = itemHeader;
  const payload = isRuntimeNumber(length) ? reader.bytes(length) : reader.line();
  return payload ? { payload, type: itemHeader.type } : null;
}

/** The envelope headers and its first event payload, or null when the envelope is malformed. */
function parseEnvelope(body: Uint8Array): ParsedEnvelope | null {
  const reader = new EnvelopeReader(body);
  const headers = parseJson(reader.line());
  if (!isJsonObject(headers)) {
    return null;
  }
  let event: JsonObject | undefined;
  while (!reader.done) {
    const item = readItem(reader);
    if (!item) {
      return null;
    }
    if (item.type === "event" && event === undefined) {
      const payload = parseJson(item.payload);
      if (!isJsonObject(payload)) {
        return null;
      }
      event = payload;
    }
  }
  return { event, headers };
}

type Forwardable =
  | { body: string; kind: "forward" }
  | { kind: "forbidden" | "invalid" | "too-large" };

/** Rebuilds the envelope as one scrubbed error event for the allowed DSN, under the cap. */
function forwardableEnvelope(body: Uint8Array, allowed: SentryDsn): Forwardable {
  const parsed = parseEnvelope(body);
  if (!parsed) {
    return { kind: "invalid" };
  }
  const declaredDsn = isRuntimeString(parsed.headers.dsn)
    ? normalizeSentryDsn(parsed.headers.dsn)
    : undefined;
  if (!declaredDsn) {
    return { kind: "invalid" };
  }
  if (declaredDsn !== allowed.dsn) {
    return { kind: "forbidden" };
  }
  // Sessions, client reports, attachments, transactions, replays, and every other item type
  // are dropped; an envelope with no error event left is refused.
  if (!parsed.event || parsed.event.type !== undefined) {
    return { kind: "invalid" };
  }
  const headers = sanitizeEnvelopeHeaders(parsed.headers, allowed.dsn);
  // SAFETY: the payload is untrusted JSON; scrubEvent type-checks every field it keeps and
  // builds a new event from its allowlist, so nothing unchecked reaches Sentry.
  const event = fitEventToEnvelope(headers, parsed.event as Event, SENTRY_MAX_EVENT_BYTES);
  if (!event) {
    return { kind: "too-large" };
  }
  const serialized = serializeEventEnvelope(headers, event);
  if (utf8ByteLength(serialized) > SENTRY_MAX_EVENT_BYTES) {
    return { kind: "too-large" };
  }
  return { body: serialized, kind: "forward" };
}

const REFUSAL_STATUS = { forbidden: 403, invalid: 400, "too-large": 413 } as const;

/**
 * Relays one envelope. Answers 404 when monitoring is not configured, so the path looks like
 * any other missing route, and returns only Sentry's status code and rate-limit headers.
 */
export async function relaySentryEnvelope(
  request: Request,
  dependencies: SentryTunnelDependencies
) {
  const allowed = dependencies.allowedDsn;
  if (!allowed) {
    return status(404);
  }
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!DECIMAL.test(declaredLength.trim())) {
      return status(400);
    }
    if (Number(declaredLength) > SENTRY_TUNNEL_MAX_BYTES) {
      return status(413);
    }
  }
  const read = await readCappedBody(
    request,
    SENTRY_TUNNEL_MAX_BYTES,
    dependencies.bodyTimeoutMs ?? SENTRY_TUNNEL_BODY_TIMEOUT_MS
  );
  if (read.kind !== "complete") {
    return status(read.kind === "too-large" ? 413 : 408);
  }
  const forwardable = forwardableEnvelope(read.bytes, allowed);
  if (forwardable.kind !== "forward") {
    return status(REFUSAL_STATUS[forwardable.kind]);
  }
  try {
    const upstream = await dependencies.fetch(allowed.envelopeUrl, {
      body: forwardable.body,
      headers: { "Content-Type": "application/x-sentry-envelope" },
      method: "POST",
      // A redirect could send the envelope to a host nobody approved.
      redirect: "error",
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    return status(upstream.status, upstream.headers);
  } catch {
    return status(502);
  }
}
