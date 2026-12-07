import type { JsonValue } from "@/lib/jsonValue";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { normalizeSentryDsn } from "./policy.mjs";

/**
 * Same-origin relay for browser Sentry envelopes, served at SENTRY_TUNNEL_PATH.
 *
 * The browser posts to this site instead of a Sentry ingest host, so the Content Security
 * Policy needs no third-party origin and ad blockers do not drop error reports. The relay
 * forwards only to the configured DSNs, caps the body, and adds nothing from the visitor's
 * request: no cookies, no IP address, no referrer, no request headers.
 */

/** Scrubbed events are at most 16 KiB; this leaves room for the envelope framing. */
export const SENTRY_TUNNEL_MAX_BYTES = 65_536;
const FORWARD_TIMEOUT_MS = 10_000;
const NEWLINE = 0x0a;

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export interface SentryTunnelDependencies {
  allowedDsns: string[];
  fetch: Fetch;
}

/** The DSNs this deployment may relay to: the browser DSN and the server DSN, when valid. */
export function configuredSentryDsns(
  browserDsn: string | undefined,
  serverDsn: string | undefined
) {
  const dsns = [normalizeSentryDsn(browserDsn), normalizeSentryDsn(serverDsn)].filter(
    isRuntimeString
  );
  return [...new Set(dsns)];
}

/** Sentry's envelope endpoint for a DSN, with the public key as the auth parameter. */
export function sentryEnvelopeUrl(dsn: string) {
  const url = new URL(dsn);
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  const prefix = segments.length > 0 ? `/${segments.join("/")}` : "";
  const endpoint = new URL(`${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`);
  endpoint.searchParams.set("sentry_version", "7");
  endpoint.searchParams.set("sentry_key", decodeURIComponent(url.username));
  return endpoint.toString();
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

/**
 * Reads the body, aborting as soon as it passes `maxBytes`, so a client that lies about
 * Content-Length cannot make the server buffer an unbounded body. Returns null when too large.
 */
async function readCappedBody(request: Request, maxBytes: number) {
  if (!request.body) {
    return new Uint8Array();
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
    })
  );
  try {
    return new Uint8Array(await new Response(capped).arrayBuffer());
  } catch {
    return null;
  }
}

function parseJson(text: string): JsonValue {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function envelopeDsn(body: Uint8Array) {
  const end = body.indexOf(NEWLINE);
  const header = parseJson(new TextDecoder().decode(end === -1 ? body : body.subarray(0, end)));
  return isRuntimeObject(header) && !Array.isArray(header) && isRuntimeString(header.dsn)
    ? header.dsn
    : undefined;
}

/**
 * Relays one envelope. Answers 404 when monitoring is not configured, so the path looks like
 * any other missing route, and returns only Sentry's status code and rate-limit headers.
 */
export async function relaySentryEnvelope(
  request: Request,
  dependencies: SentryTunnelDependencies
) {
  if (dependencies.allowedDsns.length === 0) {
    return status(404);
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (!(Number.isFinite(declaredLength) && declaredLength > 0)) {
    return status(411);
  }
  if (declaredLength > SENTRY_TUNNEL_MAX_BYTES) {
    return status(413);
  }
  const body = await readCappedBody(request, SENTRY_TUNNEL_MAX_BYTES);
  if (!body) {
    return status(413);
  }
  const dsn = envelopeDsn(body);
  if (!dsn) {
    return status(400);
  }
  if (!dependencies.allowedDsns.includes(dsn)) {
    return status(403);
  }
  try {
    const upstream = await dependencies.fetch(sentryEnvelopeUrl(dsn), {
      body,
      headers: { "Content-Type": "application/x-sentry-envelope" },
      method: "POST",
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    return status(upstream.status, upstream.headers);
  } catch {
    return status(502);
  }
}
