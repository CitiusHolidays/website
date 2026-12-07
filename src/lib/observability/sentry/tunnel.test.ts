import { describe, expect, test } from "bun:test";
import {
  parseSentryDsn,
  SENTRY_MAX_EVENT_BYTES,
  SENTRY_REDACTION_POLICY_VERSION,
} from "./policy.mjs";
import { relaySentryEnvelope, SENTRY_TUNNEL_MAX_BYTES } from "./tunnel";

const BROWSER_DSN =
  "https://0123456789abcdef0123456789abcdef@o11.ingest.sentry.io/4500000000000011";
const SERVER_DSN = "https://fedcba9876543210fedcba9876543210@o11.ingest.sentry.io/4500000000000012";
const allowedDsn = parseSentryDsn(BROWSER_DSN);
const EVENT_ID = "7b9d5cadc42d4bf69870055f4a550014";

interface ForwardedCall {
  init: RequestInit;
  url: string;
}

function recordingFetch(response = () => new Response(null, { status: 200 })) {
  const calls: ForwardedCall[] = [];
  return {
    calls,
    fetch: (url: string, init: RequestInit) => {
      calls.push({ init, url });
      return Promise.resolve(response());
    },
  };
}

/** One JSON line of a hand-built envelope: its headers or an item header. */
interface EnvelopeLine {
  readonly [key: string]: string | number | boolean | EnvelopeLine | undefined;
}

function envelope(headers: EnvelopeLine, items: ReadonlyArray<readonly [EnvelopeLine, string]>) {
  return [
    JSON.stringify(headers),
    ...items.flatMap(([header, payload]) => [JSON.stringify(header), payload]),
  ].join("\n");
}

function errorPayload(value = "Booking failed for traveller@example.com") {
  return JSON.stringify({
    event_id: EVENT_ID,
    exception: {
      values: [{ mechanism: { handled: false, type: "onerror" }, type: "Error", value }],
    },
    level: "error",
    platform: "javascript",
    user: { email: "traveller@example.com" },
  });
}

const EVENT_HEADERS = {
  dsn: BROWSER_DSN,
  event_id: EVENT_ID,
  sdk: { name: "sentry.javascript.nextjs", version: "11.23.0" },
  sent_at: "2026-12-06T10:00:00.000Z",
  trace: {
    public_key: "0123456789abcdef0123456789abcdef",
    trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
    transaction: "/account/trips/priya",
  },
};

function post(body: BodyInit, headers: Record<string, string> = {}) {
  return new Request("https://citiusholidays.com/monitoring", { body, headers, method: "POST" });
}

/** Relays each body through its own recording upstream and reports what happened to it. */
function relayEach(bodies: readonly string[]) {
  return Promise.all(
    bodies.map(async (body) => {
      const upstream = recordingFetch();
      const response = await relaySentryEnvelope(post(body), {
        allowedDsn,
        fetch: upstream.fetch,
      });
      return { body, calls: upstream.calls, status: response.status };
    })
  );
}

function streamOf(chunks: string[], close = true) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
      if (close) {
        controller.close();
      }
    },
  });
}

function streamedPost(stream: ReadableStream<Uint8Array>) {
  // SAFETY: Bun's RequestInit accepts `duplex`, which a streamed request body requires; the DOM
  // typings this project compiles against do not list it yet.
  return new Request("https://citiusholidays.com/monitoring", {
    body: stream,
    duplex: "half",
    method: "POST",
  } as RequestInit);
}

function forwardedEnvelope(call: ForwardedCall | undefined) {
  const body = String(call?.init.body ?? "");
  const [headers = "", ...rest] = body.split("\n");
  const items: Array<{ header: string; payload: string }> = [];
  for (let index = 0; index < rest.length; index += 2) {
    items.push({ header: rest[index] ?? "", payload: rest[index + 1] ?? "" });
  }
  return { body, headers: JSON.parse(headers), items };
}

describe("Sentry tunnel", () => {
  test("Answers 404 and forwards nothing when no browser DSN is configured", async () => {
    const upstream = recordingFetch();
    const response = await relaySentryEnvelope(
      post(envelope(EVENT_HEADERS, [[{ type: "event" }, errorPayload()]])),
      {
        allowedDsn: undefined,
        fetch: upstream.fetch,
      }
    );
    expect(response.status).toBe(404);
    expect(upstream.calls).toHaveLength(0);
  });

  test("Forwards a re-serialized, re-scrubbed event to the browser DSN's endpoint and refuses redirects", async () => {
    const upstream = recordingFetch();
    const response = await relaySentryEnvelope(
      post(envelope(EVENT_HEADERS, [[{ type: "event" }, errorPayload()]])),
      {
        allowedDsn,
        fetch: upstream.fetch,
      }
    );
    expect(response.status).toBe(200);
    expect(upstream.calls).toHaveLength(1);
    const [call] = upstream.calls;
    expect(call?.url).toBe("https://o11.ingest.sentry.io/api/4500000000000011/envelope/");
    expect(call?.init.redirect).toBe("error");
    expect(call?.init.method).toBe("POST");
    const forwarded = forwardedEnvelope(call);
    // The trace header (route name, public key, trace id) is not forwarded.
    expect(forwarded.headers).toEqual({
      dsn: BROWSER_DSN,
      event_id: EVENT_ID,
      sdk: { name: "sentry.javascript.nextjs", version: "11.23.0" },
      sent_at: "2026-12-06T10:00:00.000Z",
    });
    expect(forwarded.items.map((item) => item.header)).toEqual(['{"type":"event"}']);
    const event = JSON.parse(forwarded.items[0]?.payload ?? "{}");
    expect(event.exception.values[0].value).toBe("Booking failed for [email]");
    expect(event.user).toBeUndefined();
    expect(event.tags).toEqual({ redaction_policy_version: SENTRY_REDACTION_POLICY_VERSION });
    // Sentry must not infer the visitor's IP, even though the browser's event did not say so.
    expect(event.sdk).toEqual({ settings: { infer_ip: "never" } });
    expect(forwarded.body).not.toContain("traveller@example.com");
  });

  test("Never vouches for server build paths: a browser envelope loses server debug images", async () => {
    const upstream = recordingFetch();
    const serverChunk = "app:///_next/server/chunks/ssr/page.js";
    const payload = JSON.stringify({
      debug_meta: {
        images: [
          {
            code_file: serverChunk,
            debug_id: "c3a5b1d2-0000-4000-8000-000000000001",
            type: "sourcemap",
          },
        ],
      },
      exception: { values: [{ type: "Error", value: "x" }] },
    });
    await relaySentryEnvelope(post(envelope(EVENT_HEADERS, [[{ type: "event" }, payload]])), {
      allowedDsn,
      fetch: upstream.fetch,
    });
    const event = JSON.parse(forwardedEnvelope(upstream.calls[0]).items[0]?.payload ?? "{}");
    expect(event.debug_meta).toBeUndefined();
  });

  test("Relays only the browser DSN: the server DSN and other projects are refused", async () => {
    const otherProjects = [
      SERVER_DSN,
      "https://0123456789abcdef0123456789abcdef@o11.ingest.sentry.io/1",
    ].map((dsn) => envelope({ ...EVENT_HEADERS, dsn }, [[{ type: "event" }, errorPayload()]]));
    for (const result of await relayEach(otherProjects)) {
      expect(result.status, result.body).toBe(403);
      expect(result.calls).toHaveLength(0);
    }
    // A DSN the SDK would rewrite (here, with a password) is not even a DSN to the relay.
    const response = await relaySentryEnvelope(
      post(
        envelope({ ...EVENT_HEADERS, dsn: BROWSER_DSN.replace("@", ":secret@") }, [
          [{ type: "event" }, errorPayload()],
        ])
      ),
      { allowedDsn, fetch: recordingFetch().fetch }
    );
    expect(response.status).toBe(400);
  });

  test("Drops attachments, sessions, client reports, transactions, and replays", async () => {
    const attachment = 'guest list\n{"type":"event"}\npriya@example.com';
    const upstream = recordingFetch();
    const response = await relaySentryEnvelope(
      post(
        envelope(EVENT_HEADERS, [
          [
            {
              filename: "notes.txt",
              length: new TextEncoder().encode(attachment).length,
              type: "attachment",
            },
            attachment,
          ],
          [{ type: "session" }, '{"sid":"1","status":"ok","attrs":{"ip_address":"{{auto}}"}}'],
          [{ type: "client_report" }, '{"discarded_events":[]}'],
          [{ type: "event" }, errorPayload()],
          [{ type: "transaction" }, '{"type":"transaction","transaction":"/account/priya"}'],
          [{ type: "replay_event" }, '{"urls":["/account?guest=priya"]}'],
        ])
      ),
      { allowedDsn, fetch: upstream.fetch }
    );
    expect(response.status).toBe(200);
    const forwarded = forwardedEnvelope(upstream.calls[0]);
    expect(forwarded.items.map((item) => item.header)).toEqual(['{"type":"event"}']);
    expect(forwarded.body).not.toContain("priya");
    expect(forwarded.body).not.toContain("guest list");
  });

  test("Refuses an envelope with no error event left, forwarding nothing", async () => {
    const bodies = [
      envelope(EVENT_HEADERS, [[{ type: "session" }, '{"sid":"1","status":"ok"}']]),
      envelope(EVENT_HEADERS, [[{ type: "client_report" }, '{"discarded_events":[]}']]),
      envelope(EVENT_HEADERS, [[{ type: "event" }, '{"type":"transaction","spans":[]}']]),
      envelope(EVENT_HEADERS, []),
    ];
    for (const result of await relayEach(bodies)) {
      expect(result.status, result.body).toBe(400);
      expect(result.calls).toHaveLength(0);
    }
  });

  test("Forwards only the first event of an envelope", async () => {
    const upstream = recordingFetch();
    await relaySentryEnvelope(
      post(
        envelope(EVENT_HEADERS, [
          [{ type: "event" }, errorPayload("first")],
          [{ type: "event" }, errorPayload("second")],
        ])
      ),
      { allowedDsn, fetch: upstream.fetch }
    );
    const forwarded = forwardedEnvelope(upstream.calls[0]);
    expect(forwarded.items).toHaveLength(1);
    expect(forwarded.body).toContain("first");
    expect(forwarded.body).not.toContain("second");
  });

  test("Caps the bytes actually forwarded at 16 KiB, trimming the event to fit", async () => {
    const frames = Array.from({ length: 50 }, (_, index) => ({
      filename: `https://citiusholidays.com/_next/static/chunks/${"a".repeat(200)}-${index}.js`,
      function: `render${index}`,
      lineno: index,
    }));
    const payload = JSON.stringify({
      exception: {
        values: Array.from({ length: 4 }, (_, index) => ({
          stacktrace: { frames },
          type: `Error${index}`,
          value: "x",
        })),
      },
    });
    const body = envelope(EVENT_HEADERS, [[{ type: "event" }, payload]]);
    expect(new TextEncoder().encode(body).length).toBeGreaterThan(SENTRY_MAX_EVENT_BYTES);
    expect(new TextEncoder().encode(body).length).toBeLessThan(SENTRY_TUNNEL_MAX_BYTES);
    const upstream = recordingFetch();
    const response = await relaySentryEnvelope(post(body), { allowedDsn, fetch: upstream.fetch });
    expect(response.status).toBe(200);
    const forwarded = forwardedEnvelope(upstream.calls[0]);
    expect(new TextEncoder().encode(forwarded.body).length).toBeLessThanOrEqual(
      SENTRY_MAX_EVENT_BYTES
    );
    expect(JSON.parse(forwarded.items[0]?.payload ?? "{}").exception.values).toHaveLength(1);
  });

  test("Rejects malformed envelopes", async () => {
    const bodies = [
      "not json",
      `${JSON.stringify(EVENT_HEADERS)}\n{"length":3}\nabc`,
      `${JSON.stringify(EVENT_HEADERS)}\n{"type":"attachment","length":999}\nabc`,
      `${JSON.stringify(EVENT_HEADERS)}\n{"type":"event"}\nnot json`,
      `${JSON.stringify({ ...EVENT_HEADERS, dsn: undefined })}\n{"type":"event"}\n${errorPayload()}`,
    ];
    for (const result of await relayEach(bodies)) {
      expect(result.status, result.body).toBe(400);
      expect(result.calls).toHaveLength(0);
    }
  });

  test("Accepts a body without Content-Length and caps it while streaming", async () => {
    const body = envelope(EVENT_HEADERS, [[{ type: "event" }, errorPayload()]]);
    const half = Math.floor(body.length / 2);
    const upstream = recordingFetch();
    const request = streamedPost(streamOf([body.slice(0, half), body.slice(half)]));
    expect(request.headers.get("content-length")).toBeNull();
    const accepted = await relaySentryEnvelope(request, { allowedDsn, fetch: upstream.fetch });
    expect(accepted.status).toBe(200);
    expect(upstream.calls).toHaveLength(1);

    // The oversized body never ends: the relay must stop at the cap and cancel the stream, not
    // wait for the end or for the (here very long) body deadline.
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
      start(controller) {
        for (let index = 0; index < 5; index += 1) {
          controller.enqueue(new TextEncoder().encode("x".repeat(16_384)));
        }
      },
    });
    const started = Date.now();
    const refused = await relaySentryEnvelope(streamedPost(endless), {
      allowedDsn,
      bodyTimeoutMs: 60_000,
      fetch: upstream.fetch,
    });
    expect(refused.status).toBe(413);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(cancelled).toBe(true);
    expect(upstream.calls).toHaveLength(1);
  });

  test("Checks a declared Content-Length before reading", async () => {
    const body = envelope(EVENT_HEADERS, [[{ type: "event" }, errorPayload()]]);
    const upstream = recordingFetch();
    const invalid = await relaySentryEnvelope(post(body, { "content-length": "12abc" }), {
      allowedDsn,
      fetch: upstream.fetch,
    });
    expect(invalid.status).toBe(400);
    const tooLarge = await relaySentryEnvelope(
      post(body, { "content-length": String(SENTRY_TUNNEL_MAX_BYTES + 1) }),
      { allowedDsn, fetch: upstream.fetch }
    );
    expect(tooLarge.status).toBe(413);
    expect(upstream.calls).toHaveLength(0);
  });

  test("Gives up with 408 when the body does not arrive before the deadline", async () => {
    const upstream = recordingFetch();
    const stalled = streamedPost(streamOf([JSON.stringify(EVENT_HEADERS)], false));
    const started = Date.now();
    const response = await relaySentryEnvelope(stalled, {
      allowedDsn,
      bodyTimeoutMs: 50,
      fetch: upstream.fetch,
    });
    expect(response.status).toBe(408);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(upstream.calls).toHaveLength(0);
  });

  test("Passes Sentry's status and rate-limit headers through, and answers 502 when unreachable", async () => {
    const body = envelope(EVENT_HEADERS, [[{ type: "event" }, errorPayload()]]);
    const limited = recordingFetch(
      () =>
        new Response(null, {
          headers: { "retry-after": "60", "set-cookie": "a=b", "x-sentry-rate-limits": "60:error" },
          status: 429,
        })
    );
    const response = await relaySentryEnvelope(post(body), { allowedDsn, fetch: limited.fetch });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(response.headers.get("x-sentry-rate-limits")).toBe("60:error");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");

    const unreachable = await relaySentryEnvelope(post(body), {
      allowedDsn,
      fetch: () => Promise.reject(new TypeError("redirect")),
    });
    expect(unreachable.status).toBe(502);
  });
});
