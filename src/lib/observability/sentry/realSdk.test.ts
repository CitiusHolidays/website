import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../../../test-helpers/runChild";
import { parseSentryDsn, SENTRY_MAX_EVENT_BYTES } from "./policy.mjs";
// Type-only: importing the harness's values would run it in the test process.
import type { HarnessResult } from "./realSdk.harness";
import { relaySentryEnvelope } from "./tunnel";

/**
 * Runs the real @sentry/nextjs 11.23.0 SDK with this site's options and checks the envelopes it
 * would put on the wire. realSdk.harness.ts is bundled once per runtime with that runtime's
 * export conditions (browser, Node, edge) and each scenario runs in its own child process.
 * The child runs under Bun by default; set SENTRY_HARNESS_RUNNER=node to run it under Node.
 */

const REPO_ROOT = path.resolve(import.meta.dir, "../../../..");
const HARNESS_ENTRY = path.join(import.meta.dir, "realSdk.harness.ts");
const OUTPUT_MARK = "SENTRY_HARNESS_RESULT ";
// A port and a path prefix, so the SDK's own DSN serialization is compared with the canonical
// form for more than the simplest DSN shape.
const HARNESS_DSN =
  "https://0123456789abcdef0123456789abcdef@o11.ingest.sentry.io:8443/relay/4500000000000011";
const RUNNER = process.env.SENTRY_HARNESS_RUNNER || process.execPath;

type Runtime = "browser" | "edge" | "node";

const BUILD_FLAGS = {
  browser: ["--target=browser", "--external=jsdom"],
  edge: ["--target=node", "--conditions=edge-light"],
  node: ["--target=node"],
} satisfies Record<Runtime, string[]>;

/** Envelope headers as the SDK wrote them; the tests check which ones survive. */
interface DecodedEnvelopeHeaders {
  dsn?: string;
  event_id?: string;
  sdk?: { name: string; version: string };
  sent_at?: string;
  trace?: { trace_id?: string };
}

interface DecodedEnvelope {
  bytes: Uint8Array<ArrayBuffer>;
  headers: DecodedEnvelopeHeaders;
  items: Array<{ header: { type?: string }; payload: string }>;
  text: string;
}

let bundleDirectory = "";

function decode(base64: string): DecodedEnvelope {
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  const text = new TextDecoder().decode(bytes);
  const [headerLine = "{}", ...rest] = text.split("\n");
  const items: DecodedEnvelope["items"] = [];
  for (let index = 0; index < rest.length; index += 2) {
    items.push({ header: JSON.parse(rest[index] ?? "{}"), payload: rest[index + 1] ?? "" });
  }
  return { bytes, headers: JSON.parse(headerLine), items, text };
}

async function runHarness(runtime: Runtime, scenario: string) {
  const result = await runChild(
    RUNNER,
    [path.join(bundleDirectory, `${runtime}.mjs`), scenario, runtime, HARNESS_DSN],
    {
      cwd: bundleDirectory,
      env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
      timeoutMs: 25_000,
    }
  );
  const line = result.stdout.split("\n").find((entry) => entry.startsWith(OUTPUT_MARK));
  if (result.status !== 0 || !line) {
    throw new Error(`Harness ${runtime} ${scenario} failed (${result.status}):\n${result.stderr}`);
  }
  // SAFETY: the line is written by realSdk.harness.ts in this repository as a HarnessResult.
  const output = JSON.parse(line.slice(OUTPUT_MARK.length)) as HarnessResult;
  return { envelopes: output.envelopes.map(decode), facts: output.facts };
}

function eventPayload(envelope: DecodedEnvelope | undefined) {
  return JSON.parse(envelope?.items[0]?.payload ?? "{}");
}

/** Posts one recorded SDK envelope to the tunnel and records what it would forward to Sentry. */
async function relayRecorded(envelope: DecodedEnvelope) {
  const forwarded: { body: string; url: string }[] = [];
  const response = await relaySentryEnvelope(
    new Request("https://citiusholidays.com/monitoring", { body: envelope.bytes, method: "POST" }),
    {
      allowedDsn: parseSentryDsn(HARNESS_DSN),
      fetch: (url, init) => {
        forwarded.push({ body: String(init.body), url });
        return Promise.resolve(new Response(null, { status: 200 }));
      },
    }
  );
  return { envelope, forwarded, status: response.status };
}

beforeAll(async () => {
  const cache = path.join(REPO_ROOT, "node_modules", ".cache");
  await mkdir(cache, { recursive: true });
  // Inside the repository so the browser bundle's external `jsdom` import resolves.
  bundleDirectory = await mkdtemp(path.join(cache, "citius-sentry-harness-"));
  const builds = await Promise.all(
    Object.entries(BUILD_FLAGS).map(([runtime, flags]) =>
      runChild(
        process.execPath,
        [
          "build",
          HARNESS_ENTRY,
          ...flags,
          `--outfile=${path.join(bundleDirectory, `${runtime}.mjs`)}`,
        ],
        { cwd: REPO_ROOT, env: { HOME: process.env.HOME, PATH: process.env.PATH } }
      )
    )
  );
  for (const build of builds) {
    if (build.status !== 0) {
      throw new Error(`Harness bundle failed:\n${build.stderr}`);
    }
  }
}, CHILD_TEST_TIMEOUT_MS);

afterAll(async () => {
  if (bundleDirectory) {
    await rm(bundleDirectory, { force: true, recursive: true });
  }
});

describe("Real Sentry SDK with this site's options", () => {
  test(
    "Browser: DOM breadcrumbs are never recorded, so a traveller's name in an aria-label cannot leave",
    async () => {
      const { envelopes, facts } = await runHarness("browser", "breadcrumbs");
      // The SDK's isolation scope, read before any scrubber runs, holds the navigation only:
      // the click is never collected, so the scrubber is not what keeps the name out.
      expect(facts).toEqual({ recordedCategories: "navigation" });
      expect(envelopes).toHaveLength(1);
      const [envelope] = envelopes;
      expect(envelope?.text).not.toContain("Priya");
      expect(envelope?.text).not.toContain("ui.click");
      expect(envelope?.text).not.toContain("priya@example.com");
      expect(eventPayload(envelope).breadcrumbs).toEqual([
        {
          category: "navigation",
          data: { from: "/portal/travel-schedule", to: "/portal/trips/[id]" },
          timestamp: expect.any(Number),
        },
      ]);
    },
    CHILD_TEST_TIMEOUT_MS
  );

  test(
    "Browser: the SDK serializes the DSN exactly as the canonical parser does",
    async () => {
      const { envelopes } = await runHarness("browser", "breadcrumbs");
      expect(parseSentryDsn(HARNESS_DSN)?.dsn).toBe(HARNESS_DSN);
      expect(envelopes[0]?.headers.dsn).toBe(HARNESS_DSN);
    },
    CHILD_TEST_TIMEOUT_MS
  );

  for (const runtime of ["browser", "node", "edge"] as const) {
    test(
      `${runtime}: every envelope is one error event within 16 KiB after the SDK's own enrichment`,
      async () => {
        const { envelopes } = await runHarness(runtime, "sizes");
        expect(envelopes.length).toBeGreaterThanOrEqual(5);
        // The sweep really reached the cap, so a passing run is not a vacuous one.
        expect(Math.max(...envelopes.map((envelope) => envelope.bytes.length))).toBeGreaterThan(
          SENTRY_MAX_EVENT_BYTES - 512
        );
        for (const envelope of envelopes) {
          expect(envelope.bytes.length).toBeLessThanOrEqual(SENTRY_MAX_EVENT_BYTES);
          expect(envelope.items.map((item) => item.header)).toEqual([{ type: "event" }]);
          expect(
            Object.keys(envelope.headers).every((key) =>
              ["dsn", "event_id", "sdk", "sent_at"].includes(key)
            )
          ).toBe(true);
          expect(eventPayload(envelope).sdk).toEqual({
            name: "sentry.javascript.nextjs",
            settings: { infer_ip: "never" },
            version: "11.23.0",
          });
        }
      },
      CHILD_TEST_TIMEOUT_MS
    );
  }

  for (const runtime of ["node", "edge"] as const) {
    test(
      `${runtime}: a server build chunk keeps its exact path and source-map debug image`,
      async () => {
        const { envelopes } = await runHarness(runtime, "debugIds");
        expect(envelopes).toHaveLength(1);
        const event = eventPayload(envelopes[0]);
        const chunk = "app:///_next/server/chunks/ssr/[root-of-the-server]__0a1b2c._.js";
        expect(event.exception.values[0].stacktrace.frames.at(-1).filename).toBe(chunk);
        expect(event.debug_meta).toEqual({
          images: [
            {
              code_file: chunk,
              debug_id: "c3a5b1d2-0000-4000-8000-000000000001",
              type: "sourcemap",
            },
          ],
        });
      },
      CHILD_TEST_TIMEOUT_MS
    );
  }

  for (const runtime of ["node", "edge"] as const) {
    test(
      `${runtime}: an incoming sampled sentry-trace and baggage start no span; only error events are sent`,
      async () => {
        const { envelopes, facts } = await runHarness(runtime, "trace");
        expect(facts).toEqual({
          spanRecording: false,
          spanStreaming: false,
          traceLifecycle: "static",
        });
        expect(envelopes).toHaveLength(2);
        for (const envelope of envelopes) {
          expect(envelope.items.map((item) => item.header)).toEqual([{ type: "event" }]);
          expect(envelope.headers.trace).toBeUndefined();
          expect(envelope.text).not.toContain("secret");
          expect(envelope.text).not.toContain("priya@example.com");
        }
      },
      CHILD_TEST_TIMEOUT_MS
    );
  }

  test(
    "Tunnel: real browser SDK envelopes become one scrubbed error event, or nothing",
    async () => {
      const { envelopes } = await runHarness("browser", "raw");
      const itemTypes = envelopes.map((envelope) => envelope.items.map((item) => item.header.type));
      expect(itemTypes).toContainEqual(["event", "attachment"]);
      expect(itemTypes).toContainEqual(["session"]);
      const relayed = await Promise.all(envelopes.map(relayRecorded));
      for (const { envelope, forwarded, status } of relayed) {
        const hasEvent = envelope.items.some((item) => item.header.type === "event");
        expect(status).toBe(hasEvent ? 200 : 400);
        expect(forwarded).toHaveLength(hasEvent ? 1 : 0);
        for (const call of forwarded) {
          expect(call.url).toBe(
            "https://o11.ingest.sentry.io:8443/relay/api/4500000000000011/envelope/"
          );
          const [headers = "", itemHeader, ...rest] = call.body.split("\n");
          expect(JSON.parse(headers).trace).toBeUndefined();
          expect(itemHeader).toBe('{"type":"event"}');
          expect(rest).toHaveLength(1);
          expect(call.body).not.toContain("priya@example.com");
          expect(call.body).not.toContain("guest list");
          expect(new TextEncoder().encode(call.body).length).toBeLessThanOrEqual(
            SENTRY_MAX_EVENT_BYTES
          );
        }
      }
    },
    CHILD_TEST_TIMEOUT_MS
  );
});
