import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { isRuntimeString } from "@/lib/runtimeValues";
import { buildSentryOptions } from "./options";

/**
 * Runs the real @sentry/nextjs SDK, as resolved for one runtime, with this site's options, and
 * prints every envelope the SDK would put on the wire. realSdk.test.ts bundles this file once
 * per runtime (browser, Node, edge export conditions) and runs each scenario in a child process,
 * so SDK globals never leak into the test runner.
 *
 * Usage: <bundle> <scenario> <browser|node|edge> <dsn>
 *   breadcrumbs  browser: a click on a control whose aria-label names a traveller, a navigation
 *                with a query string, then an error
 *   debugIds     node/edge: an error in a server build chunk that carries a source-map debug ID
 *   sizes        an error whose scrubbed size sweeps across the 16 KiB cap, on one client
 *   trace        an error inside an incoming sampled `sentry-trace`/`baggage` trace, then a
 *                Next.js request error carrying the same headers
 *   raw          browser, SDK defaults without this site's options: envelopes for tunnel tests
 */

const HARNESS_OUTPUT_MARK = "SENTRY_HARNESS_RESULT ";
// A Turbopack server chunk name and the debug ID the build plugin would inject for it.
const SERVER_CHUNK = "[root-of-the-server]__0a1b2c._.js";
const SERVER_DEBUG_ID = "c3a5b1d2-0000-4000-8000-000000000001";
const harnessDsn = process.argv[4] ?? "";
const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT_SPAN_ID = "00f067aa0ba902b7";
const INCOMING_HEADERS = {
  baggage: `sentry-trace_id=${TRACE_ID},sentry-sampled=true,sentry-sample_rate=1,sentry-public_key=0123456789abcdef0123456789abcdef`,
  "sentry-trace": `${TRACE_ID}-${PARENT_SPAN_ID}-1`,
};

type SentrySdk = typeof import("@sentry/nextjs");
type SentryOptions = NonNullable<Parameters<SentrySdk["init"]>[0]>;
type TransportFactory = NonNullable<SentryOptions["transport"]>;

/** What the harness prints after HARNESS_OUTPUT_MARK; realSdk.test.ts reads it. */
export interface HarnessResult {
  envelopes: string[];
  facts: Record<string, boolean | number | string>;
}

const sent: Uint8Array[] = [];

function recordingTransport(sentry: SentrySdk): TransportFactory {
  return (options: Parameters<SentrySdk["createTransport"]>[0]) =>
    sentry.createTransport(options, (request) => {
      sent.push(
        isRuntimeString(request.body) ? new TextEncoder().encode(request.body) : request.body
      );
      return Promise.resolve({ statusCode: 200 });
    });
}

async function installBrowserGlobals() {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://citiusholidays.com/portal/travel-schedule",
  });
  const { window } = dom;
  // The globals the browser SDK and the scenarios read; listeners stay bound to the window.
  const globals = {
    addEventListener: window.addEventListener.bind(window),
    document: window.document,
    Element: window.Element,
    Event: window.Event,
    HTMLElement: window.HTMLElement,
    history: window.history,
    location: window.location,
    MouseEvent: window.MouseEvent,
    Node: window.Node,
    navigator: window.navigator,
    removeEventListener: window.removeEventListener.bind(window),
  };
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
  }
  return dom;
}

function siteOptions(sentry: SentrySdk, runtime: string): SentryOptions {
  const shared = { dsn: harnessDsn, environment: "preview", release: "a".repeat(40) };
  const options =
    runtime === "browser"
      ? buildSentryOptions({
          ...shared,
          breadcrumbsIntegration: sentry.breadcrumbsIntegration,
          runtime,
        })
      : buildSentryOptions({ ...shared, runtime: "server" });
  return { ...options, transport: recordingTransport(sentry) };
}

function stackFor(runtime: string, frames: number, nameLength: number) {
  const lines = Array.from({ length: frames }, (_, index) => {
    const file =
      runtime === "browser"
        ? `https://citiusholidays.com/_next/static/chunks/${"a".repeat(nameLength)}.js`
        : `/var/task/.next/server/chunks/${"a".repeat(nameLength)}.js`;
    return `    at render${index} (${file}:1:${index + 1})`;
  });
  return `Error: sweep\n${lines.join("\n")}`;
}

/**
 * Frame-name lengths (start, step) for each runtime's frame shape: the first event serializes
 * to about 15 KB and each step adds about 180 to 200 bytes, so the ten steps cross the 16 KiB
 * cap. Ten, because that is the per-source rate cap of the one client each run gets.
 */
const SWEEP = {
  browser: [176, 4],
  edge: [176, 4],
  node: [320, 9],
} as const;
const SWEEP_STEPS = 10;

async function sizes(sentry: SentrySdk, runtime: string): Promise<HarnessResult["facts"]> {
  sentry.init(siteOptions(sentry, runtime));
  const [start, step] = runtime === "node" || runtime === "edge" ? SWEEP[runtime] : SWEEP.browser;
  for (let index = 0; index < SWEEP_STEPS; index += 1) {
    const error = new Error("sweep");
    error.stack = stackFor(runtime, 50, start + index * step);
    sentry.captureException(error);
  }
  await sentry.flush(3000);
  return { steps: SWEEP_STEPS };
}

async function breadcrumbs(sentry: SentrySdk) {
  sentry.init(siteOptions(sentry, "browser"));
  const button = document.createElement("button");
  button.setAttribute("aria-label", "Remove Priya Sharma from Goa trip");
  button.textContent = "Remove";
  document.body.append(button);
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  history.pushState(
    {},
    "",
    "/portal/trips/jx7b8k2m9q4w6e1r3t5y8u0i2o4p6a8s?guest=priya@example.com#notes"
  );
  // What the SDK collected, before any scrubber runs: collection itself must skip the click.
  const recorded = sentry
    .getIsolationScope()
    .getScopeData()
    .breadcrumbs.map((breadcrumb) => breadcrumb.category ?? "");
  sentry.captureException(new Error("Booking table failed"));
  await sentry.flush(2000);
  return { recordedCategories: recorded.join(",") };
}

/**
 * A server error in a build chunk with a debug ID, as the build plugin injects it: the server
 * SDK rewrites the `.next` path to `app:///_next`, and the event must keep that path and its
 * source-map debug image so Sentry can symbolicate it.
 */
async function debugIds(sentry: SentrySdk, runtime: string) {
  const chunk = path.join(process.cwd(), ".next", "server", "chunks", "ssr", SERVER_CHUNK);
  process.env._sentryRewriteFramesDistDir = ".next";
  Object.defineProperty(globalThis, "_sentryDebugIds", {
    configurable: true,
    value: { [`Error\n    at inject (${chunk}:1:1)`]: SERVER_DEBUG_ID },
  });
  sentry.init(siteOptions(sentry, runtime));
  const error = new Error("Itinerary render failed");
  error.stack = `Error: Itinerary render failed\n    at render (${chunk}:10:5)`;
  sentry.captureException(error);
  await sentry.flush(3000);
  return {};
}

async function trace(sentry: SentrySdk, runtime: string) {
  sentry.init(siteOptions(sentry, runtime));
  const facts: HarnessResult["facts"] = {};
  await sentry.continueTrace(
    { baggage: INCOMING_HEADERS.baggage, sentryTrace: INCOMING_HEADERS["sentry-trace"] },
    () =>
      sentry.startSpan(
        { forceTransaction: true, name: "GET /portal/trips", op: "http.server" },
        (span) => {
          facts.spanRecording = span.isRecording();
          sentry.captureException(new Error("Itinerary render failed"));
        }
      )
  );
  await sentry.captureRequestError(
    new Error("Request failed"),
    {
      headers: { ...INCOMING_HEADERS, cookie: "session=secret", "user-agent": "HarnessAgent/1.0" },
      method: "GET",
      path: "/portal/trips?guest=priya@example.com",
    },
    { routePath: "/portal/trips", routerKind: "App Router", routeType: "render" }
  );
  await sentry.flush(3000);
  const client = sentry.getClient();
  facts.spanStreaming = Boolean(client?.getIntegrationByName("SpanStreaming"));
  facts.traceLifecycle = String(client?.getOptions().traceLifecycle);
  return facts;
}

async function raw(sentry: SentrySdk) {
  sentry.init({
    dsn: harnessDsn,
    release: "harness",
    transport: recordingTransport(sentry),
    tunnel: "/monitoring",
  });
  sentry
    .getCurrentScope()
    .addAttachment({ data: "guest list: priya@example.com", filename: "notes.txt" });
  sentry.captureException(new Error("Raw failure for priya@example.com"));
  await sentry.flush(2000);
  return {};
}

async function main() {
  const [scenario = "", runtime = ""] = process.argv.slice(2);
  if (runtime === "edge") {
    // Next's edge runtime provides this global; the edge SDK uses it for request isolation.
    Object.defineProperty(globalThis, "AsyncLocalStorage", {
      configurable: true,
      value: AsyncLocalStorage,
    });
  }
  if (runtime === "browser") {
    await installBrowserGlobals();
  }
  const sentry = await import("@sentry/nextjs");
  const scenarios = new Map<string, () => Promise<HarnessResult["facts"]>>([
    ["breadcrumbs", () => breadcrumbs(sentry)],
    ["debugIds", () => debugIds(sentry, runtime)],
    ["raw", () => raw(sentry)],
    ["sizes", () => sizes(sentry, runtime)],
    ["trace", () => trace(sentry, runtime)],
  ]);
  const run = scenarios.get(scenario);
  if (!run) {
    throw new Error(`Unknown scenario: ${scenario}`);
  }
  const facts = await run();
  const result: HarnessResult = {
    envelopes: sent.map((bytes) => Buffer.from(bytes).toString("base64")),
    facts,
  };
  process.stdout.write(`${HARNESS_OUTPUT_MARK}${JSON.stringify(result)}\n`);
  process.exit(0);
}

await main();
