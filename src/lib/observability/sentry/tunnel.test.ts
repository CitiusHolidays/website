import { describe, expect, test } from "bun:test";
import {
  configuredSentryDsns,
  relaySentryEnvelope,
  SENTRY_TUNNEL_MAX_BYTES,
  sentryEnvelopeUrl,
} from "./tunnel";

const DSN = "https://0123456789abcdef@o123.ingest.sentry.io/4567";

interface ForwardedCall {
  init: RequestInit;
  url: string;
}

function envelope(dsn: string, extra = "") {
  return `${JSON.stringify({ dsn, sent_at: "2026-12-06T00:00:00Z" })}\n{"type":"event"}\n{"message":"x"}${extra}`;
}

function tunnelRequest(body: string, headers: Record<string, string> = {}) {
  return new Request("https://citiusholidays.com/monitoring", {
    body,
    headers: {
      "content-length": String(new TextEncoder().encode(body).byteLength),
      "content-type": "text/plain;charset=UTF-8",
      cookie: "better-auth.session_token=secret",
      referer: "https://citiusholidays.com/account?token=1",
      "user-agent": "Mozilla/5.0",
      "x-forwarded-for": "203.0.113.4",
      ...headers,
    },
    method: "POST",
  });
}

function recordingFetch(response = new Response(null, { status: 200 })) {
  const calls: ForwardedCall[] = [];
  return {
    calls,
    fetch: (url: string, init: RequestInit) => {
      calls.push({ init, url });
      return Promise.resolve(response);
    },
  };
}

describe("Sentry tunnel", () => {
  test("Is a 404 when no DSN is configured, without reading or forwarding anything", async () => {
    const upstream = recordingFetch();
    const response = await relaySentryEnvelope(tunnelRequest(envelope(DSN)), {
      allowedDsns: configuredSentryDsns(undefined, " "),
      fetch: upstream.fetch,
    });
    expect(response.status).toBe(404);
    expect(upstream.calls).toHaveLength(0);
  });

  test("Forwards an allowed envelope with no visitor headers", async () => {
    const upstream = recordingFetch(
      new Response("ingest body", { headers: { "x-sentry-rate-limits": "60:error" }, status: 200 })
    );
    const response = await relaySentryEnvelope(tunnelRequest(envelope(DSN)), {
      allowedDsns: configuredSentryDsns(DSN, DSN),
      fetch: upstream.fetch,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(response.headers.get("x-sentry-rate-limits")).toBe("60:error");
    expect(upstream.calls).toHaveLength(1);
    expect(upstream.calls[0]?.url).toBe(
      "https://o123.ingest.sentry.io/api/4567/envelope/?sentry_version=7&sentry_key=0123456789abcdef"
    );
    expect(upstream.calls[0]?.init.headers).toEqual({
      "Content-Type": "application/x-sentry-envelope",
    });
  });

  test("Refuses envelopes for other DSNs, malformed envelopes, and oversized bodies", async () => {
    const upstream = recordingFetch();
    const dependencies = { allowedDsns: [DSN], fetch: upstream.fetch };
    const other = "https://ffff@o999.ingest.sentry.io/1";
    expect((await relaySentryEnvelope(tunnelRequest(envelope(other)), dependencies)).status).toBe(
      403
    );
    expect((await relaySentryEnvelope(tunnelRequest("not json\n{}"), dependencies)).status).toBe(
      400
    );
    const huge = envelope(DSN, "x".repeat(SENTRY_TUNNEL_MAX_BYTES));
    expect((await relaySentryEnvelope(tunnelRequest(huge), dependencies)).status).toBe(413);
    const lyingLength = tunnelRequest(huge, { "content-length": "10" });
    expect((await relaySentryEnvelope(lyingLength, dependencies)).status).toBe(413);
    const noLength = tunnelRequest(envelope(DSN), { "content-length": "" });
    expect((await relaySentryEnvelope(noLength, dependencies)).status).toBe(411);
    expect(upstream.calls).toHaveLength(0);
  });

  test("Answers 502 when Sentry cannot be reached", async () => {
    const response = await relaySentryEnvelope(tunnelRequest(envelope(DSN)), {
      allowedDsns: [DSN],
      fetch: () => Promise.reject(new Error("offline")),
    });
    expect(response.status).toBe(502);
  });

  test("Builds the envelope URL for self-hosted DSNs with a path prefix", () => {
    expect(sentryEnvelopeUrl("https://key@sentry.example.com:8443/base/42")).toBe(
      "https://sentry.example.com:8443/base/api/42/envelope/?sentry_version=7&sentry_key=key"
    );
  });
});
