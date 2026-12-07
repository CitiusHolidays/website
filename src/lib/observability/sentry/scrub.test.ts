import { describe, expect, test } from "bun:test";
import type { Event } from "@sentry/nextjs";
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

  test("Drops the user, server name, extra data, and contexts outside the allowlist", () => {
    const scrubbed = scrubEvent(
      errorEvent({
        contexts: {
          booking: { travellerEmail: "traveller@example.com" },
          browser: { name: "Chrome", version: "140" },
          nextjs: { request_path: "/account/trips/jd7f3k2m9x8q1w5e4r6t0y2u3i4o5p6a?tab=1" },
          profile: { profile_id: "1" },
        },
        extra: { formValues: { phone: "+91 98765 43210" } },
        server_name: "ip-10-0-0-1",
        user: { email: "traveller@example.com", id: "user-1", ip_address: "203.0.113.4" },
      })
    );
    expect(scrubbed?.user).toBeUndefined();
    expect(scrubbed?.server_name).toBeUndefined();
    expect(scrubbed?.extra).toBeUndefined();
    expect(scrubbed?.contexts).toEqual({
      browser: { name: "Chrome", version: "140" },
      nextjs: { request_path: "/account/trips/[id]" },
    });
  });

  test("Redacts exception values and keeps frame locations exact without query strings", () => {
    const scrubbed = scrubEvent(errorEvent());
    const exception = scrubbed?.exception?.values?.[0];
    expect(exception?.value).toBe("Failed for [email]");
    expect(exception?.stacktrace?.frames?.[0]).toEqual({
      abs_path: undefined,
      colno: 4,
      debug_id: undefined,
      filename: "https://citiusholidays.com/_next/static/chunks/app.js",
      function: "render",
      in_app: true,
      instruction_addr: undefined,
      lineno: 12,
      module: undefined,
      platform: undefined,
    });
  });

  test("Keeps breadcrumb messages redacted, drops breadcrumb data and console text", () => {
    const scrubbed = scrubEvent(
      errorEvent({
        breadcrumbs: [
          {
            category: "navigation",
            data: { from: "/a?x=1", to: "/account?token=2" },
            message: "Opened /account?token=2 for traveller@example.com",
            timestamp: 1,
          },
          {
            category: "console",
            level: "log",
            message: "user phone +91 98765 43210",
            timestamp: 2,
          },
        ],
      })
    );
    expect(scrubbed?.breadcrumbs).toEqual([
      {
        category: "navigation",
        level: undefined,
        message: "Opened /account for [email]",
        timestamp: 1,
        type: undefined,
      },
      { category: "console", level: "log", message: undefined, timestamp: 2, type: undefined },
    ]);
  });

  test("Stamps the redaction policy version and redacts tag values", () => {
    const scrubbed = scrubEvent(errorEvent({ tags: { lead: "traveller@example.com" } }));
    expect(scrubbed?.tags).toEqual({
      lead: "[email]",
      redaction_policy_version: SENTRY_REDACTION_POLICY_VERSION,
    });
  });

  test("Trims an oversized event under the cap instead of sending it whole", () => {
    const frames = Array.from({ length: 200 }, (_, index) => ({
      filename: `https://citiusholidays.com/_next/static/chunks/${"a".repeat(60)}-${index}.js`,
      function: `handler${index}`,
      lineno: index,
    }));
    const breadcrumbs = Array.from({ length: 100 }, (_, index) => ({
      category: "ui.click",
      message: `clicked button number ${index} ${"x".repeat(200)}`,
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
    const fingerprint = Array.from({ length: 200 }, (_, index) => `${"part".repeat(50)}${index}`);
    expect(scrubEvent(errorEvent({ fingerprint }), 2048)).toBeNull();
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
