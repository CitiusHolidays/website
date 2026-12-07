import { describe, expect, test } from "bun:test";
import type { Event } from "@sentry/nextjs";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { SENTRY_MAX_EVENT_BYTES, SENTRY_REDACTION_POLICY_VERSION } from "./policy.mjs";
import {
  createBeforeSend,
  createSourceRateLimiter,
  eventByteLength,
  eventSource,
  redactText,
  sanitizeUrl,
  scrubEvent,
} from "./scrub";

function errorEvent(overrides: Event = {}): Event {
  return {
    exception: {
      values: [
        {
          mechanism: { handled: false, type: "auto.browser.global_handlers.onerror" },
          stacktrace: {
            frames: [
              {
                colno: 4,
                context_line: "throw new Error(secret)",
                filename: "https://citiusholidays.com/_next/static/chunks/app.js?v=abc#frag",
                function: "render",
                in_app: true,
                lineno: 12,
                pre_context: ["const secret = 1;"],
                vars: { password: "hunter2" },
              },
            ],
          },
          type: "Error",
          value: "Failed for traveller@example.com",
        },
      ],
    },
    ...overrides,
  };
}

describe("redactText", () => {
  test("Redacts email addresses", () => {
    expect(redactText("Contact Priya.Sharma+trips@citius.example.co.in now")).toBe(
      "Contact [email] now"
    );
  });

  test("Redacts phone numbers in common international and Indian formats", () => {
    for (const phone of ["+91 98765 43210", "(555) 123-4567", "+1-415-555-0100", "98765-43210"]) {
      const redacted = redactText(`Call ${phone} today`);
      expect(redacted, phone).toBe("Call [phone] today");
    }
  });

  test("Redacts passport-like document numbers and long digit runs", () => {
    expect(redactText("Passport K1234567 rejected")).toBe("Passport [document] rejected");
    expect(redactText("Visa AB12345678 pending")).toBe("Visa [document] pending");
    expect(redactText("Account 123456789012 failed")).toBe("Account [number] failed");
  });

  test("Keeps short numbers, status codes, and ordinary words", () => {
    expect(redactText("Request failed with status 500 after 3 retries")).toBe(
      "Request failed with status 500 after 3 retries"
    );
  });

  test("Strips query strings and fragments from absolute URLs and paths", () => {
    expect(
      redactText(
        "GET https://citiusholidays.com/account/bookings?token=abc&email=a@b.co#top failed"
      )
    ).toBe("GET https://citiusholidays.com/account/bookings failed");
    expect(redactText("navigated to /portal/queries?search=Sharma#row")).toBe(
      "navigated to /portal/queries"
    );
  });

  test("Strips query strings and fragments from relative and document-relative URLs", () => {
    expect(redactText("GET profile?guest=Priya%20Sharma&tab=2 failed")).toBe("GET profile failed");
    expect(redactText("fetch(./trips?name=Priya) and (../export.csv?ids=4,5)")).toBe(
      "fetch(./trips and (../export.csv"
    );
    expect(redactText("redirected to ?token=abc&next=/portal")).toBe("redirected to ");
    expect(redactText("open docs/itinerary.html#priya-sharma then a=b#c")).toBe(
      "open docs/itinerary.html then a=b"
    );
    expect(redactText("callback #access_token=abc&state=Priya")).toBe("callback ");
    // Standalone fragments and sentence punctuation are not URLs.
    expect(redactText("Minified React error #418; is this fine?")).toBe(
      "Minified React error #418; is this fine?"
    );
  });

  test("Strips fragments on extensionless relative paths, keeping standalone React error codes", () => {
    expect(redactText("See profile#Priya-Sharma for details")).toBe("See profile for details");
    expect(redactText("open trips/2026#guest-list now")).toBe("open trips/2026 now");
    expect(redactText('href="account#Priya"')).toBe('href="account"');
    expect(redactText("Minified React error #418; see (#423) and [#425]")).toBe(
      "Minified React error #418; see (#423) and [#425]"
    );
    expect(redactText("state (#id_token=abc) lost")).toBe("state ( lost");
  });

  test("Redacts 128 KiB of adversarial text in linear time", () => {
    // Each input made a pattern rescan the rest of the input from every position: fragment-free
    // paths, dotted or dashed runs with no email or token in them, and long letter runs.
    const adversarialInputs = [
      (size: number) => "a/".repeat(size / 2),
      (size: number) => "a.".repeat(size / 2),
      (size: number) => "a-".repeat(size / 2),
      (size: number) => "1-".repeat(size / 2),
      (size: number) => `${"a.".repeat(size / 2)}@`,
      (size: number) => "a".repeat(size),
    ];
    const fastest = (input: string) =>
      Math.min(
        ...Array.from({ length: 3 }, () => {
          const start = performance.now();
          redactText(input);
          sanitizeUrl(input);
          return performance.now() - start;
        })
      );
    for (const makeInput of adversarialInputs) {
      const small = fastest(makeInput(32_768));
      const large = fastest(makeInput(131_072));
      // A generous ceiling: the quadratic patterns took seconds here.
      expect(large).toBeLessThan(250);
      // Four times the input may cost about four times the time, never sixteen.
      expect(large).toBeLessThan(small * 8 + 25);
    }
  });

  test("Redacts bearer tokens, JWTs, and secret assignments", () => {
    expect(redactText("Authorization: Bearer abc.def-ghi")).toBe("Authorization: Bearer [token]");
    expect(redactText("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl here")).toBe(
      "jwt [token] here"
    );
    expect(redactText("password=hunter2 session: s3cr3t")).toBe(
      "password=[redacted] session: [redacted]"
    );
  });

  test("Redacts Convex document ids and IPv4 addresses", () => {
    expect(redactText("Missing jd7f3k2m9x8q1w5e4r6t0y2u3i4o5p6a")).toBe("Missing [id]");
    expect(redactText("from 203.0.113.42")).toBe("from [ip]");
  });

  test("Bounds the length of any text", () => {
    const long = "word ".repeat(1000);
    expect(redactText(long).length).toBeLessThan(1100);
    expect(redactText(long)).toEndWith("[truncated]");
  });
});

describe("sanitizeUrl", () => {
  test("Drops the query and fragment and redacts identifiers in the path", () => {
    expect(sanitizeUrl("https://citiusholidays.com/u/traveller@example.com?x=1#y")).toBe(
      "https://citiusholidays.com/u/[email]"
    );
  });
});

describe("scrubEvent", () => {
  test("Drops request bodies, cookies, query strings, env, and all but the user-agent header", () => {
    const scrubbed = scrubEvent(
      errorEvent({
        request: {
          cookies: { session: "abc" },
          data: { email: "traveller@example.com" },
          env: { REMOTE_ADDR: "203.0.113.4" },
          headers: {
            Authorization: "Bearer secret",
            Cookie: "session=abc",
            Referer: "https://citiusholidays.com/account?token=1",
            "User-Agent": "Mozilla/5.0",
            "X-Forwarded-For": "203.0.113.4",
          },
          method: "POST",
          query_string: "token=abc",
          url: "https://citiusholidays.com/account/bookings?token=abc",
        },
      })
    );
    expect(scrubbed?.request).toEqual({
      headers: { "user-agent": "Mozilla/5.0" },
      method: "POST",
      url: "https://citiusholidays.com/account/bookings",
    });
  });

  test("Builds the event from an allowlist: unknown top-level fields and SDK lists are dropped", () => {
    const scrubbed = scrubEvent(
      fromAny({
        ...errorEvent(),
        environment: "preview",
        extra: { formValues: { phone: "+91 98765 43210" } },
        modules: { react: "19" },
        release: "a".repeat(40),
        sdk: {
          integrations: ["Breadcrumbs", "GlobalHandlers"],
          name: "sentry.javascript.nextjs",
          packages: [{ name: "npm:@sentry/nextjs", version: "11.23.0" }],
          version: "11.23.0",
        },
        server_name: "ip-10-0-0-1",
        travellerNotes: "Priya Sharma, passport K1234567",
        user: { email: "traveller@example.com", id: "user-1", ip_address: "203.0.113.4" },
      })
    );
    const sentKeys = Object.entries(scrubbed ?? {})
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
    expect(sentKeys.sort()).toEqual([
      "contexts",
      "environment",
      "exception",
      "release",
      "sdk",
      "tags",
    ]);
    expect(scrubbed?.release).toBe("a".repeat(40));
    expect(scrubbed?.sdk).toEqual({
      name: "sentry.javascript.nextjs",
      settings: { infer_ip: "never" },
      version: "11.23.0",
    });
  });

  test("Keeps only allowlisted keys of allowlisted contexts", () => {
    const scrubbed = scrubEvent(
      errorEvent({
        contexts: {
          app: { app_memory: 1024, app_name: "citius", app_start_time: "2026-12-06T10:00:00Z" },
          booking: { travellerEmail: "traveller@example.com" },
          browser: { name: "Chrome", traveller: "Priya Sharma", version: "140" },
          cloud_resource: { "cloud.region": "bom1" },
          culture: { locale: "en-IN", timezone: "Asia/Kolkata" },
          device: { arch: "arm64", free_memory: 1 },
          nextjs: {
            extra_note: "Priya Sharma",
            request_path: "/account/trips/jd7f3k2m9x8q1w5e4r6t0y2u3i4o5p6a?tab=1",
            route_type: "render",
          },
          os: { build: "priya-macbook", kernel_version: "Darwin priya.local", name: "macOS" },
          trace: { op: "Priya", span_id: "bc629fc3b4aae9e7", trace_id: "not-a-trace-id" },
        },
      })
    );
    expect<object | undefined>(scrubbed?.contexts).toEqual({
      app: { app_memory: 1024, app_start_time: "2026-12-06T10:00:00Z" },
      browser: { name: "Chrome", version: "140" },
      nextjs: { request_path: "/account/trips/[id]", route_type: "render" },
      os: { name: "macOS" },
      trace: { span_id: "bc629fc3b4aae9e7" },
    });
  });

  test("Keeps only allowlisted tags, redacts their values, and stamps the policy version", () => {
    const scrubbed = scrubEvent(
      errorEvent({
        tags: {
          boundary: "portal for traveller@example.com",
          lead: "traveller@example.com",
          source: "react-boundary",
          traveller: "Priya Sharma",
          turbopack: true,
          "user.email": "traveller@example.com",
        },
      })
    );
    expect(scrubbed?.tags).toEqual({
      boundary: "portal for [email]",
      redaction_policy_version: SENTRY_REDACTION_POLICY_VERSION,
      source: "react-boundary",
      turbopack: true,
    });
  });

  test("Redacts exception values and keeps build-asset frame paths exact without the query", () => {
    const scrubbed = scrubEvent(errorEvent());
    const exception = scrubbed?.exception?.values?.[0];
    expect(exception?.value).toBe("Failed for [email]");
    expect(exception?.stacktrace?.frames?.[0]).toEqual({
      colno: 4,
      filename: "https://citiusholidays.com/_next/static/chunks/app.js",
      function: "render",
      in_app: true,
      lineno: 12,
    });
  });

  test("Sanitizes frame function names and every path that is not a build asset", () => {
    const frames = [
      {
        abs_path: "app:///_next/static/chunks/pages/trips-0a1b2c3d.js?dpl=abc",
        filename: "app:///_next/static/chunks/pages/trips-0a1b2c3d.js?dpl=abc",
        function: "loadTraveller(traveller@example.com)",
        module: "trips.priya@example.com",
      },
      {
        abs_path: "/home/priya.sharma@example.com/app/server.js",
        filename: "https://citiusholidays.com/portal/trips/jd7f3k2m9x8q1w5e4r6t0y2u3i4o5p6a?x=1",
        function: "Object.<anonymous>",
      },
      { filename: "https://citiusholidays.com/_next/static/../../users/priya.js" },
    ];
    const scrubbed = scrubEvent(
      errorEvent({ exception: { values: [{ stacktrace: { frames }, type: "Error" }] } })
    );
    expect(scrubbed?.exception?.values?.[0]?.stacktrace?.frames).toEqual([
      {
        abs_path: "app:///_next/static/chunks/pages/trips-0a1b2c3d.js",
        filename: "app:///_next/static/chunks/pages/trips-0a1b2c3d.js",
        function: "loadTraveller([email])",
        module: "[email]",
      },
      {
        abs_path: "/home/[email]/app/server.js",
        filename: "https://citiusholidays.com/portal/trips/[id]",
        function: "Object.<anonymous>",
      },
      { filename: "https://citiusholidays.com/_next/static/../../users/priya.js" },
    ]);
  });

  test("Keeps debug images only as exact build-asset source maps, with no other fields", () => {
    const debugId = "0f3e8a1c-6b2d-4e5f-9a7b-1c2d3e4f5a6b";
    const scrubbed = scrubEvent(
      errorEvent({
        debug_meta: {
          images: [
            {
              code_file: "app:///_next/static/chunks/app-0a1b2c3d.js?dpl=abc",
              debug_id: debugId,
              type: "sourcemap",
            },
            fromAny({
              code_file: "app:///_next/static/chunks/main.js",
              code_id: "priya@example.com",
              debug_file: "/Users/priya/build.map",
              debug_id: debugId,
              image_addr: "0x0",
              type: "sourcemap",
            }),
            {
              code_file: "/home/priya.sharma@example.com/server.js",
              debug_id: debugId,
              type: "sourcemap",
            },
            {
              code_file: "app:///_next/static/chunks/x.js",
              debug_id: "not-a-uuid",
              type: "sourcemap",
            },
            { code_file: "wasm.wasm", code_id: "abc", debug_id: debugId, type: "wasm" },
          ],
        },
      })
    );
    expect(scrubbed?.debug_meta).toEqual({
      images: [
        {
          code_file: "app:///_next/static/chunks/app-0a1b2c3d.js",
          debug_id: debugId,
          type: "sourcemap",
        },
        { code_file: "app:///_next/static/chunks/main.js", debug_id: debugId, type: "sourcemap" },
      ],
    });
  });

  test("Keeps server build paths and their debug images exact on the server capture path only", () => {
    const debugId = "c3a5b1d2-0000-4000-8000-000000000001";
    // As the Node SDK reports it after DistDirRewriteFrames (checked against 11.23.0).
    const serverChunk = "app:///_next/server/chunks/ssr/[root-of-the-server]__0a1b2c._.js";
    const event = errorEvent({
      debug_meta: { images: [{ code_file: serverChunk, debug_id: debugId, type: "sourcemap" }] },
      exception: {
        values: [
          {
            stacktrace: { frames: [{ filename: serverChunk, function: "render", lineno: 10 }] },
            type: "Error",
            value: "Itinerary render failed",
          },
        ],
      },
    });
    const server = scrubEvent(event, SENTRY_MAX_EVENT_BYTES, "server");
    expect(server?.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename).toBe(serverChunk);
    expect(server?.debug_meta).toEqual({
      images: [{ code_file: serverChunk, debug_id: debugId, type: "sourcemap" }],
    });
    // The browser and the tunnel never vouch for server paths: no server debug image survives.
    expect(scrubEvent(event)?.debug_meta).toBeUndefined();
    // The server side does not keep client chunks or arbitrary server paths exact either.
    const other = scrubEvent(
      errorEvent({
        debug_meta: {
          images: [
            { code_file: "/var/task/priya@example.com/x.js", debug_id: debugId, type: "sourcemap" },
          ],
        },
      }),
      SENTRY_MAX_EVENT_BYTES,
      "server"
    );
    expect(other?.debug_meta).toBeUndefined();
  });

  test("Stamps sdk.settings.infer_ip never on every event, even one without SDK info", () => {
    expect(scrubEvent(errorEvent())?.sdk?.settings).toEqual({ infer_ip: "never" });
    expect(
      scrubEvent(
        fromAny({
          ...errorEvent(),
          sdk: { name: "x", settings: { infer_ip: "auto" }, version: "1" },
        })
      )?.sdk?.settings
    ).toEqual({ infer_ip: "never" });
  });

  test("Drops UI breadcrumbs exactly as the browser SDK records them", () => {
    // The shape of the Breadcrumbs integration's DOM handler: the element path in `message`,
    // including the aria-label a staff screen sets to a traveller's name.
    const scrubbed = scrubEvent(
      errorEvent({
        breadcrumbs: [
          {
            category: "ui.click",
            message:
              'body > div.workspace > button[aria-label="Remove Priya Sharma from Goa trip"]',
            timestamp: 1_796_618_233.104,
            type: "default",
          },
          {
            category: "ui.input",
            message: 'input[name="traveller"][aria-label="Priya Sharma"]',
            timestamp: 1_796_618_233.2,
          },
        ],
      })
    );
    expect(scrubbed?.breadcrumbs).toBeUndefined();
    expect(JSON.stringify(scrubbed)).not.toContain("Priya");
  });

  test("Keeps navigation breadcrumbs as paths only, plus the site's own breadcrumbs", () => {
    const scrubbed = scrubEvent(
      errorEvent({
        breadcrumbs: [
          {
            category: "navigation",
            data: {
              from: "/portal/travel-schedule?guest=Priya",
              to: "/portal/trips/jd7f3k2m9x8q1w5e4r6t0y2u3i4o5p6a?guest=priya@example.com#notes",
            },
            message: "Opened trip for traveller@example.com",
            timestamp: 1,
          },
          { category: "console", level: "log", message: "phone +91 98765 43210", timestamp: 2 },
          {
            category: "fetch",
            data: { url: "/api/trips?guest=Priya" },
            timestamp: 3,
            type: "http",
          },
          { category: "sentry.event", message: "Error: Failed for Priya", timestamp: 4 },
          { category: "citius.export", level: "info", message: "Export for a@b.co", timestamp: 5 },
        ],
      })
    );
    expect(scrubbed?.breadcrumbs).toEqual([
      {
        category: "navigation",
        data: { from: "/portal/travel-schedule", to: "/portal/trips/[id]" },
        timestamp: 1,
      },
      { category: "citius.export", level: "info", message: "Export for [email]", timestamp: 5 },
    ]);
  });

  test("Never sends a non-error event", () => {
    expect(scrubEvent(fromPartial<Event>({ ...errorEvent(), type: "transaction" }))).toBeNull();
    expect(scrubEvent(fromPartial<Event>({ ...errorEvent(), type: "feedback" }))).toBeNull();
  });

  test("Survives malformed input without throwing", () => {
    const malformed: Event = fromAny({
      breadcrumbs: { 0: "x" },
      contexts: 3,
      debug_meta: { images: "none" },
      exception: { values: "boom" },
      fingerprint: [1, "Priya@example.com"],
      request: "GET /",
      sdk: [],
      tags: ["a"],
    });
    expect<object | null>(scrubEvent(malformed)).toEqual({
      contexts: {},
      fingerprint: ["[email]"],
      sdk: { name: undefined, settings: { infer_ip: "never" }, version: undefined },
      tags: { redaction_policy_version: SENTRY_REDACTION_POLICY_VERSION },
    });
  });

  test("Trims an oversized event under the cap instead of sending it whole", () => {
    const frames = Array.from({ length: 200 }, (_, index) => ({
      filename: `https://citiusholidays.com/_next/static/chunks/${"a".repeat(60)}-${index}.js`,
      function: `handler${index}`,
      lineno: index,
    }));
    const breadcrumbs = Array.from({ length: 100 }, (_, index) => ({
      category: "citius.step",
      message: `step ${index} ${"x".repeat(200)}`,
      timestamp: index,
    }));
    const oversized: Event = {
      breadcrumbs,
      exception: {
        values: Array.from({ length: 8 }, (_, index) => ({
          stacktrace: { frames },
          type: `Error${index}`,
          value: "nested failure",
        })),
      },
    };
    expect(eventByteLength(oversized)).toBeGreaterThan(SENTRY_MAX_EVENT_BYTES);
    const scrubbed = scrubEvent(oversized);
    expect(scrubbed).not.toBeNull();
    expect(eventByteLength(scrubbed ?? {})).toBeLessThanOrEqual(SENTRY_MAX_EVENT_BYTES);
    expect(scrubbed?.breadcrumbs).toBeUndefined();
    expect(scrubbed?.exception?.values).toHaveLength(1);
    expect(scrubbed?.exception?.values?.[0]?.type).toBe("Error7");
  });

  test("Drops an event that cannot be brought under the cap", () => {
    // Even trimmed to one exception and twenty frames, the event is over a 200-byte cap.
    expect(scrubEvent(errorEvent(), 200)).toBeNull();
  });
});

describe("eventSource", () => {
  test("Classifies events by boundary tag or handler mechanism", () => {
    expect(eventSource(errorEvent())).toBe("window-error");
    expect(eventSource({ tags: { source: "react-boundary" } })).toBe("react-boundary");
    expect(
      eventSource({
        exception: {
          values: [
            {
              mechanism: {
                handled: false,
                type: "auto.browser.global_handlers.onunhandledrejection",
              },
            },
          ],
        },
      })
    ).toBe("unhandled-rejection");
    expect(
      eventSource({
        exception: {
          values: [
            { mechanism: { handled: false, type: "auto.function.nextjs.on_request_error" } },
          ],
        },
      })
    ).toBe("next-server");
    expect(eventSource({ message: "plain" })).toBe("other");
  });
});

describe("Rate cap", () => {
  test("Allows 10 events per source per minute, independently per source", () => {
    let now = 0;
    const limiter = createSourceRateLimiter(10, 60_000, () => now);
    const allowed = Array.from({ length: 12 }, () => limiter.allow("window-error"));
    expect(allowed.filter(Boolean)).toHaveLength(10);
    expect(limiter.allow("react-boundary")).toBe(true);
    now = 59_999;
    expect(limiter.allow("window-error")).toBe(false);
    now = 60_000;
    expect(limiter.allow("window-error")).toBe(true);
  });

  test("beforeSend scrubs, then drops events past the cap for that source", () => {
    const beforeSend = createBeforeSend(createSourceRateLimiter(2, 60_000, () => 0));
    const first = beforeSend(errorEvent());
    expect(first?.exception?.values?.[0]?.value).toBe("Failed for [email]");
    expect(beforeSend(errorEvent())).not.toBeNull();
    expect(beforeSend(errorEvent())).toBeNull();
    expect(beforeSend({ tags: { source: "react-boundary" } })).not.toBeNull();
  });
});
