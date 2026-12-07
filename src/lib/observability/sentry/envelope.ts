import type { ErrorEvent, Event, init } from "@sentry/nextjs";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { SENTRY_MAX_EVENT_BYTES } from "./policy.mjs";
import { type SentryBuildSide, scrubEvent } from "./scrub";

/**
 * The last check before anything leaves for Sentry, shared by the SDK envelope guard and the
 * same-origin tunnel. `beforeSend` runs before the SDK finishes the event: afterwards it still
 * adds its integration and package lists and the envelope headers, including the trace header.
 * This module works on the envelope as it is about to be serialized, so the 16 KiB cap applies
 * to the bytes actually sent, and only one scrubbed error event can go out.
 */

type SentryClient = NonNullable<ReturnType<typeof init>>;
type SentryIntegration = Parameters<SentryClient["addIntegration"]>[0];

/**
 * The parts of an envelope the guard reads and replaces. Every SDK envelope type fits it, so the
 * guard can swap any envelope's contents for a single error event, or for nothing.
 */
interface MutableEnvelope {
  0: IncomingEnvelopeHeaders;
  1: Array<readonly [{ readonly type?: string }, object | string]>;
}

/**
 * Envelope headers as the SDK or a browser sent them. The types say what a well-formed
 * envelope holds; nothing enforces them, so every field is checked again before it is kept.
 */
export interface IncomingEnvelopeHeaders {
  readonly dsn?: string;
  readonly event_id?: string;
  readonly sdk?: { readonly name?: string; readonly version?: string };
  readonly sent_at?: string;
}

export interface EventEnvelopeHeaders {
  dsn?: string;
  event_id?: string;
  sdk?: { name?: string; version?: string };
  sent_at?: string;
}

const EVENT_ITEM_HEADER = { type: "event" } as const;
const HEX_32 = /^[0-9a-f]{32}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const SDK_TOKEN = /^[\w.@/+-]{1,100}$/;

export function utf8ByteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

function sdkToken(value: string | undefined) {
  return isRuntimeString(value) && SDK_TOKEN.test(value) ? value : undefined;
}

/**
 * Keeps only the envelope headers that identify the event and the SDK. The trace header (the
 * dynamic sampling context, which can carry a route name and a user segment) and anything else
 * are dropped. `dsn` is the canonical DSN the caller already validated, or omitted.
 */
export function sanitizeEnvelopeHeaders(headers: IncomingEnvelopeHeaders, dsn: string | undefined) {
  const { event_id: eventId, sdk, sent_at: sentAt } = headers;
  const sdkName = isRuntimeObject(sdk) ? sdkToken(sdk.name) : undefined;
  const sdkVersion = isRuntimeObject(sdk) ? sdkToken(sdk.version) : undefined;
  const sanitized: EventEnvelopeHeaders = {};
  if (dsn) {
    sanitized.dsn = dsn;
  }
  if (isRuntimeString(eventId) && HEX_32.test(eventId)) {
    sanitized.event_id = eventId;
  }
  if (isRuntimeString(sentAt) && ISO_TIMESTAMP.test(sentAt)) {
    sanitized.sent_at = sentAt;
  }
  if (sdkName && sdkVersion) {
    sanitized.sdk = { name: sdkName, version: sdkVersion };
  }
  return sanitized;
}

/** The SDK's envelope wire format: headers, item header, and payload, one JSON line each. */
export function serializeEventEnvelope(headers: EventEnvelopeHeaders, event: ErrorEvent) {
  return `${JSON.stringify(headers)}\n${JSON.stringify(EVENT_ITEM_HEADER)}\n${JSON.stringify(event)}`;
}

/**
 * Scrubs the event so the whole serialized envelope, framing included, fits in `maxBytes`.
 * Returns null when it cannot.
 */
export function fitEventToEnvelope(
  headers: EventEnvelopeHeaders,
  event: Event,
  maxBytes = SENTRY_MAX_EVENT_BYTES,
  buildSide: SentryBuildSide = "client"
) {
  const framing = utf8ByteLength(serializeEventEnvelope(headers, { type: undefined })) - 2;
  const scrubbed = scrubEvent(event, maxBytes - framing, buildSide);
  return scrubbed && utf8ByteLength(serializeEventEnvelope(headers, scrubbed)) <= maxBytes
    ? scrubbed
    : null;
}

/**
 * Rewrites an outgoing SDK envelope in place: one scrubbed error event under the size cap with
 * sanitized headers, or no items at all, which the SDK transport then does not send. Sessions,
 * client reports, attachments, transactions, spans, replays, logs, and anything a later SDK
 * adds are removed.
 */
function guardOutgoingEnvelope(
  envelope: MutableEnvelope,
  buildSide: SentryBuildSide,
  maxBytes: number
) {
  const headerDsn = envelope[0].dsn;
  const headers = sanitizeEnvelopeHeaders(
    envelope[0],
    isRuntimeString(headerDsn) ? headerDsn : undefined
  );
  const eventItem = envelope[1].find(([itemHeader]) => itemHeader.type === "event");
  const payload = eventItem?.[1];
  // SAFETY: an `event` item's payload is the SDK's event object (bytes are never an event);
  // scrubEvent type-checks every field it keeps and builds a new object, so no unchecked value
  // is passed on.
  const event =
    isRuntimeObject(payload) && !ArrayBuffer.isView(payload)
      ? fitEventToEnvelope(headers, payload as Event, maxBytes, buildSide)
      : null;
  envelope[0] = headers;
  envelope[1].splice(
    0,
    envelope[1].length,
    ...(event ? [[EVENT_ITEM_HEADER, event] as const] : [])
  );
}

/**
 * Runs {@link guardOutgoingEnvelope} on every envelope the client sends. Registered through
 * `beforeEnvelope`, which the SDK (11.23.0, `Client.sendEnvelope`) emits with the same envelope
 * object it then hands to its transport; a real-SDK test pins that behaviour.
 */
export function envelopeGuardIntegration(
  buildSide: SentryBuildSide = "client",
  maxBytes = SENTRY_MAX_EVENT_BYTES
): SentryIntegration {
  return {
    name: "CitiusEnvelopeGuard",
    setup(client) {
      client.on("beforeEnvelope", (envelope) =>
        guardOutgoingEnvelope(envelope, buildSide, maxBytes)
      );
    },
  };
}
