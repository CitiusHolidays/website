import type {
  Breadcrumb,
  ErrorEvent,
  Event,
  Exception,
  SeverityLevel,
  StackFrame,
} from "@sentry/nextjs";
import {
  isRuntimeBoolean,
  isRuntimeNumber,
  isRuntimeObject,
  isRuntimeString,
} from "@/lib/runtimeValues";
import { SENTRY_MAX_EVENT_BYTES, SENTRY_REDACTION_POLICY_VERSION } from "./policy.mjs";

/**
 * The one scrubber every path to Sentry runs: `beforeSend` in the browser, Node, and edge SDKs,
 * the envelope guard after the SDK has finished enriching an event, and the same-origin tunnel
 * for envelopes posted by browsers. See docs/ERROR_MONITORING_READINESS.md for the policy.
 *
 * It builds a new event from an allowlist instead of deleting known-bad fields, so a field a
 * later SDK version adds is dropped until someone reviews it. Every kept field is type-checked
 * at runtime, because the tunnel feeds it JSON from the open internet.
 */

const MAX_TEXT_LENGTH = 1024;
const MAX_SHORT_TEXT_LENGTH = 256;
const MAX_BREADCRUMBS = 30;
const MAX_EXCEPTIONS = 5;
const MAX_FRAMES = 50;
const MAX_FINGERPRINT_PARTS = 10;
const TRUNCATION_MARK = "…[truncated]";

/** Request headers that may leave the process. Everything else, including cookies, is dropped. */
const SAFE_REQUEST_HEADERS = new Set(["user-agent"]);

type ContextValueKind = "hex16" | "hex32" | "number" | "path" | "text";

/**
 * Contexts that describe the runtime, never the person, and the keys kept from each. Anything
 * not listed, including whole contexts such as `device`, `culture`, and `cloud_resource`, is
 * dropped.
 */
const SAFE_CONTEXT_KEYS = {
  app: { app_memory: "number", app_start_time: "text" },
  browser: { name: "text", version: "text" },
  nextjs: { request_path: "path", route_type: "text", router_kind: "text", router_path: "path" },
  os: { name: "text", version: "text" },
  react: { version: "text" },
  runtime: { name: "text", version: "text" },
  trace: { span_id: "hex16", trace_id: "hex32" },
} as const satisfies Readonly<Record<string, Readonly<Record<string, ContextValueKind>>>>;

type TagValueKind = "boolean" | "text";

/** Tags this site sets or the Next.js SDK sets about the build. Every other tag is dropped. */
const SAFE_TAG_KEYS = {
  boundary: "text",
  source: "text",
  turbopack: "boolean",
} as const satisfies Readonly<Record<string, TagValueKind>>;

/**
 * Breadcrumbs this site records itself use this category prefix. Only those and navigation
 * breadcrumbs are kept; UI, console, fetch, XHR, and SDK breadcrumbs are dropped.
 */
const OWN_BREADCRUMB_PREFIX = "citius.";
const UI_BREADCRUMB_PREFIX = "ui.";

const SEVERITY_LEVELS = new Set<SeverityLevel>([
  "debug",
  "error",
  "fatal",
  "info",
  "log",
  "warning",
]);

// A query string attached to any token, absolute or relative: `profile?email=a@b.c`,
// `/trips?id=1`, `?token=x`. A bare trailing `?` ends a sentence and is kept.
const QUERY_IN_TOKEN = /\?[^\s"'<>]+/g;
// Free text splits into tokens at these runs; fragments are judged one token at a time.
const TOKEN_SEPARATORS = /([\s"'<>]+)/;
// What may precede a `#` that starts its own token, as in `(#418)`.
const OPENING_PUNCTUATION = /^[([{]*$/;
const BEARER_TOKEN = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const SECRET_ASSIGNMENT =
  /\b(api[_-]?key|authorization|cookie|passw(?:or)?d|secret|session|signature|token)(["']?\s*[:=]\s*["']?)(?!bearer\b|\[)[^\s"',;&]+/gi;
// The tunnel feeds these patterns text from the open internet, so each one is linear: a match
// may start only where its run of characters starts (the captured `$1` is the character before
// it), never inside a run it would then rescan. No lookbehind: older Safari cannot parse it.
const EMAIL = /(^|[^A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const HAS_EMAIL = /(^|[^A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
// Convex document ids: lowercase base32, mixing letters and digits.
const CONVEX_ID = /\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{28,40}\b/g;
const LONG_TOKEN =
  /(^|[^A-Za-z0-9_-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g;
// Passport, visa, and similar document numbers: one or two letters then 6-9 digits.
const DOCUMENT_NUMBER = /\b[A-Za-z]{1,2}\d{6,9}\b/g;
const IPV4 = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
// Grouped phone numbers such as +91 98765 43210 or (555) 123-4567; the replacer counts digits.
// No lookbehind: older Safari cannot parse it, and this module runs in every browser.
const GROUPED_PHONE =
  /(^|[^\w+])((?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?)?\d{2,5}(?:[\s.-]\d{2,6}){1,4})/g;
const DIGIT_RUN = /\+?\d{8,}/g;
const NON_DIGIT = /\D/g;
const QUERY_START = /[?#]/;
const MIN_PHONE_DIGITS = 10;
const MAX_PHONE_DIGITS = 15;

// Next.js client build output, as the browser reports it or after the SDK's `app://` rewrite.
// Only these keep their exact path, so uploaded source maps still match.
const CLIENT_BUILD_ASSET =
  /^(?:https?:\/\/[a-z0-9.-]+(?::\d{1,5})?|app:\/\/)?\/_next\/static\/[\w.~@+()[\]%/-]+$/i;
// Next.js server build output (Node and edge) after the server SDK's DistDirRewriteFrames
// integration rewrites the absolute `.next` path to `app:///_next`. The build plugin uploads the
// `server` directory's source maps, so these keep their exact path too.
const SERVER_BUILD_ASSET = /^app:\/\/\/_next\/server\/[\w.~@+()[\]%/-]+$/;
const HEX_16 = /^[0-9a-f]{16}$/;
const HEX_32 = /^[0-9a-f]{32}$/;
const DEBUG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Release names, environments, SDK names and versions: one token, no spaces.
const IDENTIFIER_TOKEN = /^[\w.:@+-]{1,200}$/;

function truncate(value: string, limit: number) {
  return value.length > limit ? `${value.slice(0, limit)}${TRUNCATION_MARK}` : value;
}

/**
 * Removes URL fragments from free text in one linear pass over its tokens. A `#` attached to a
 * word or path (`/trips#notes`, `profile#Priya-Sharma`, `doc.html#x`, `a=b#c`) starts a
 * fragment that runs to the end of the token. A token that starts with `#` is kept, so React's
 * `error #418` codes survive, unless it carries parameters, as an OAuth `#access_token=...` does.
 */
function stripFragments(value: string) {
  if (!value.includes("#")) {
    return value;
  }
  return value
    .split(TOKEN_SEPARATORS)
    .map((token, index) => {
      const hash = token.indexOf("#");
      // Odd entries are the separators the split captured.
      if (index % 2 === 1 || hash === -1) {
        return token;
      }
      const before = token.slice(0, hash);
      const standalone = OPENING_PUNCTUATION.test(before) && !token.includes("=", hash);
      return standalone ? token : before;
    })
    .join("");
}

function stripUrlQueries(value: string) {
  return stripFragments(value.replace(QUERY_IN_TOKEN, ""));
}

function redactIdentifiers(value: string) {
  return value
    .replace(EMAIL, "$1[email]")
    .replace(CONVEX_ID, "[id]")
    .replace(LONG_TOKEN, "$1[token]")
    .replace(DOCUMENT_NUMBER, "[document]")
    .replace(IPV4, "[ip]")
    .replace(GROUPED_PHONE, (match, prefix: string, candidate: string) => {
      const digits = candidate.replace(NON_DIGIT, "").length;
      return digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS ? `${prefix}[phone]` : match;
    })
    .replace(DIGIT_RUN, "[number]");
}

/**
 * Redacts free text: query strings and fragments on absolute, relative, and document-relative
 * URLs, bearer and JWT tokens, secret assignments, email addresses, Convex ids, long tokens,
 * document numbers, IP addresses, phone numbers, and long digit runs. The result is bounded.
 */
export function redactText(value: string, limit = MAX_TEXT_LENGTH) {
  const redacted = redactIdentifiers(
    stripUrlQueries(value)
      .replace(BEARER_TOKEN, "Bearer [token]")
      .replace(JWT, "[token]")
      .replace(SECRET_ASSIGNMENT, "$1$2[redacted]")
  );
  return truncate(redacted, limit);
}

function withoutQuery(value: string) {
  const end = value.search(QUERY_START);
  return end === -1 ? value : value.slice(0, end);
}

/** Drops the query string and fragment of a URL or path, and redacts identifiers in what is left. */
export function sanitizeUrl(value: string) {
  return truncate(redactIdentifiers(withoutQuery(value)), MAX_TEXT_LENGTH);
}

/**
 * Which build output an event's frames come from. The browser and the tunnel accept only client
 * build assets; only the server SDKs' own capture path accepts server build assets.
 */
export type SentryBuildSide = "client" | "server";

/** A Next.js build asset path of that side, which is kept byte-exact for source-map matching. */
function isBuildAssetPath(value: string, side: SentryBuildSide) {
  const pattern = side === "server" ? SERVER_BUILD_ASSET : CLIENT_BUILD_ASSET;
  return pattern.test(value) && !value.includes("..") && !HAS_EMAIL.test(value);
}

function text(value: string | undefined, limit = MAX_SHORT_TEXT_LENGTH) {
  return isRuntimeString(value) ? redactText(value, limit) : undefined;
}

function finite(value: number | undefined) {
  return isRuntimeNumber(value) && Number.isFinite(value) ? value : undefined;
}

function flag(value: boolean | undefined) {
  return isRuntimeBoolean(value) ? value : undefined;
}

function identifier(value: string | undefined) {
  return isRuntimeString(value) && IDENTIFIER_TOKEN.test(value) && !HAS_EMAIL.test(value)
    ? value
    : undefined;
}

function matching(value: string | undefined, pattern: RegExp) {
  return isRuntimeString(value) && pattern.test(value) ? value : undefined;
}

function listOf<Item>(value: Item[] | undefined): Item[] {
  return Array.isArray(value) ? value : [];
}

/** Frame paths: build assets stay exact without their query; anything else is sanitized. */
function framePath(value: string | undefined, side: SentryBuildSide) {
  if (!isRuntimeString(value)) {
    return;
  }
  const path = withoutQuery(value);
  return isBuildAssetPath(path, side) ? path : sanitizeUrl(value);
}

function scrubFrame(frame: StackFrame, side: SentryBuildSide): StackFrame {
  return {
    abs_path: framePath(frame.abs_path, side),
    colno: finite(frame.colno),
    debug_id: matching(frame.debug_id, DEBUG_ID),
    filename: framePath(frame.filename, side),
    function: text(frame.function),
    in_app: flag(frame.in_app),
    lineno: finite(frame.lineno),
    module: text(frame.module),
    platform: identifier(frame.platform),
  };
}

function scrubMechanism(mechanism: Exception["mechanism"]): Exception["mechanism"] {
  if (!(isRuntimeObject(mechanism) && isRuntimeString(mechanism.type))) {
    return undefined;
  }
  return {
    exception_id: finite(mechanism.exception_id),
    handled: flag(mechanism.handled),
    is_exception_group: flag(mechanism.is_exception_group),
    parent_id: finite(mechanism.parent_id),
    source: text(mechanism.source),
    synthetic: flag(mechanism.synthetic),
    type: truncate(mechanism.type, MAX_SHORT_TEXT_LENGTH),
  };
}

function scrubException(exception: Exception, limits: EventLimits): Exception {
  const frames = listOf(exception.stacktrace?.frames).filter(isRuntimeObject);
  return {
    mechanism: scrubMechanism(exception.mechanism),
    module: text(exception.module),
    stacktrace:
      frames.length > 0
        ? {
            frames: frames
              .slice(-limits.maxFrames)
              .map((frame) => scrubFrame(frame, limits.buildSide)),
          }
        : undefined,
    type: text(exception.type),
    value: text(exception.value, MAX_TEXT_LENGTH),
  };
}

function breadcrumbPath(value: string | undefined) {
  return isRuntimeString(value) ? sanitizeUrl(value) : undefined;
}

function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | undefined {
  const category = isRuntimeString(breadcrumb.category) ? breadcrumb.category : "";
  // Defense in depth: UI breadcrumbs describe the element clicked or typed into, including its
  // aria-label, which can be a person's name. The browser SDK is configured not to record them.
  if (category.startsWith(UI_BREADCRUMB_PREFIX)) {
    return undefined;
  }
  const shared = {
    category,
    level: breadcrumb.level && SEVERITY_LEVELS.has(breadcrumb.level) ? breadcrumb.level : undefined,
    timestamp: finite(breadcrumb.timestamp),
    type: identifier(breadcrumb.type),
  };
  if (category === "navigation") {
    const data = isRuntimeObject(breadcrumb.data) ? breadcrumb.data : {};
    return {
      ...shared,
      data: { from: breadcrumbPath(data.from), to: breadcrumbPath(data.to) },
    };
  }
  if (category.startsWith(OWN_BREADCRUMB_PREFIX)) {
    return { ...shared, message: text(breadcrumb.message) };
  }
  return undefined;
}

function contextValue(value: boolean | number | string | undefined, kind: ContextValueKind) {
  switch (kind) {
    case "hex16":
      return isRuntimeString(value) ? matching(value, HEX_16) : undefined;
    case "hex32":
      return isRuntimeString(value) ? matching(value, HEX_32) : undefined;
    case "number":
      return isRuntimeNumber(value) ? finite(value) : undefined;
    case "path":
      return isRuntimeString(value) ? sanitizeUrl(value) : undefined;
    default:
      return isRuntimeString(value) ? text(value) : undefined;
  }
}

function scrubContexts(contexts: Event["contexts"]) {
  const kept: NonNullable<Event["contexts"]> = {};
  if (!isRuntimeObject(contexts)) {
    return kept;
  }
  for (const [name, keys] of Object.entries(SAFE_CONTEXT_KEYS)) {
    const context = contexts[name];
    if (!isRuntimeObject(context)) {
      continue;
    }
    const values: Record<string, number | string> = {};
    for (const [key, kind] of Object.entries(keys)) {
      const raw = context[key];
      const value =
        isRuntimeString(raw) || isRuntimeNumber(raw) || isRuntimeBoolean(raw)
          ? contextValue(raw, kind)
          : undefined;
      if (value !== undefined) {
        values[key] = value;
      }
    }
    kept[name] = values;
  }
  return kept;
}

function scrubTags(tags: Event["tags"]) {
  const kept: NonNullable<Event["tags"]> = {};
  if (isRuntimeObject(tags)) {
    for (const [key, kind] of Object.entries(SAFE_TAG_KEYS)) {
      const value = tags[key];
      if (kind === "boolean" && isRuntimeBoolean(value)) {
        kept[key] = value;
      } else if (kind === "text" && isRuntimeString(value)) {
        kept[key] = redactText(value, 200);
      }
    }
  }
  kept.redaction_policy_version = SENTRY_REDACTION_POLICY_VERSION;
  return kept;
}

function scrubRequest(request: Event["request"]): Event["request"] {
  if (!isRuntimeObject(request)) {
    return undefined;
  }
  const headers: Record<string, string> = {};
  if (isRuntimeObject(request.headers)) {
    for (const [name, value] of Object.entries(request.headers)) {
      if (SAFE_REQUEST_HEADERS.has(name.toLowerCase()) && isRuntimeString(value)) {
        headers[name.toLowerCase()] = truncate(value, MAX_SHORT_TEXT_LENGTH);
      }
    }
  }
  return {
    headers,
    method: identifier(request.method),
    url: isRuntimeString(request.url) ? sanitizeUrl(request.url) : undefined,
  };
}

function scrubDebugMeta(
  debugMeta: Event["debug_meta"],
  side: SentryBuildSide
): Event["debug_meta"] {
  const images = listOf(debugMeta?.images).flatMap((image) => {
    if (!(isRuntimeObject(image) && image.type === "sourcemap")) {
      return [];
    }
    const codeFile = isRuntimeString(image.code_file) ? withoutQuery(image.code_file) : "";
    const debugId = matching(image.debug_id, DEBUG_ID);
    return debugId && isBuildAssetPath(codeFile, side)
      ? [{ code_file: codeFile, debug_id: debugId, type: "sourcemap" as const }]
      : [];
  });
  return images.length > 0 ? { images } : undefined;
}

/** Byte length of the event as the SDK serializes it, without SDK-internal metadata. */
export function eventByteLength(event: Event) {
  const { sdkProcessingMetadata: _internal, ...sent } = event;
  return new TextEncoder().encode(JSON.stringify(sent)).length;
}

interface EventLimits {
  breadcrumbs: boolean;
  buildSide: SentryBuildSide;
  maxExceptions: number;
  maxFrames: number;
}

/**
 * Sent on every event: Sentry must not infer the sender's IP address. The SDK sets this from
 * `dataCollection`; the scrubbed event is rebuilt, so it is set again here, for the tunnel too.
 */
const SDK_SETTINGS = { infer_ip: "never" } as const;

function buildEvent(event: Event, limits: EventLimits): ErrorEvent {
  const exceptions = listOf(event.exception?.values).filter(isRuntimeObject);
  const breadcrumbs = limits.breadcrumbs
    ? listOf(event.breadcrumbs)
        .filter(isRuntimeObject)
        .slice(-MAX_BREADCRUMBS)
        .flatMap((breadcrumb) => scrubBreadcrumb(breadcrumb) ?? [])
    : [];
  const fingerprint = listOf(event.fingerprint)
    .filter(isRuntimeString)
    .slice(0, MAX_FINGERPRINT_PARTS)
    .map((part) => redactText(part, MAX_SHORT_TEXT_LENGTH));
  const logMessage = isRuntimeObject(event.logentry) ? event.logentry.message : undefined;
  return {
    breadcrumbs: breadcrumbs.length > 0 ? breadcrumbs : undefined,
    contexts: scrubContexts(event.contexts),
    debug_meta: scrubDebugMeta(event.debug_meta, limits.buildSide),
    dist: identifier(event.dist),
    environment: identifier(event.environment),
    event_id: matching(event.event_id, HEX_32),
    exception:
      exceptions.length > 0
        ? {
            values: exceptions
              .slice(-limits.maxExceptions)
              .map((exception) => scrubException(exception, limits)),
          }
        : undefined,
    fingerprint: fingerprint.length > 0 ? fingerprint : undefined,
    level: event.level && SEVERITY_LEVELS.has(event.level) ? event.level : undefined,
    logentry: isRuntimeString(logMessage) ? { message: redactText(logMessage) } : undefined,
    message: isRuntimeString(event.message) ? redactText(event.message) : undefined,
    platform: identifier(event.platform),
    release: identifier(event.release),
    request: scrubRequest(event.request),
    sdk: {
      name: isRuntimeObject(event.sdk) ? identifier(event.sdk.name) : undefined,
      settings: SDK_SETTINGS,
      version: isRuntimeObject(event.sdk) ? identifier(event.sdk.version) : undefined,
    },
    tags: scrubTags(event.tags),
    timestamp: finite(event.timestamp),
    transaction: isRuntimeString(event.transaction) ? sanitizeUrl(event.transaction) : undefined,
    type: undefined,
  };
}

/**
 * Builds the scrubbed copy of an error event, or returns null when it is not an error event or
 * cannot be brought under the size cap. Oversized events lose their breadcrumbs first, then all
 * but the newest exception and the older stack frames; an event still over the cap is dropped,
 * never sent oversized.
 */
export function scrubEvent(
  event: Event,
  maxEventBytes = SENTRY_MAX_EVENT_BYTES,
  buildSide: SentryBuildSide = "client"
): ErrorEvent | null {
  if (!isRuntimeObject(event) || event.type !== undefined) {
    return null;
  }
  const full = buildEvent(event, {
    breadcrumbs: true,
    buildSide,
    maxExceptions: MAX_EXCEPTIONS,
    maxFrames: MAX_FRAMES,
  });
  if (eventByteLength(full) <= maxEventBytes) {
    return full;
  }
  const quiet = buildEvent(event, {
    breadcrumbs: false,
    buildSide,
    maxExceptions: MAX_EXCEPTIONS,
    maxFrames: MAX_FRAMES,
  });
  if (eventByteLength(quiet) <= maxEventBytes) {
    return quiet;
  }
  const trimmed = buildEvent(event, {
    breadcrumbs: false,
    buildSide,
    maxExceptions: 1,
    maxFrames: 20,
  });
  return eventByteLength(trimmed) <= maxEventBytes ? trimmed : null;
}

export type SentryEventSource =
  | "next-server"
  | "other"
  | "react-boundary"
  | "unhandled-rejection"
  | "window-error";

/** The error source an event is rate-capped under. */
export function eventSource(event: Event): SentryEventSource {
  if (event.tags?.source === "react-boundary") {
    return "react-boundary";
  }
  const mechanism = event.exception?.values?.at(-1)?.mechanism?.type ?? "";
  if (mechanism.includes("onunhandledrejection")) {
    return "unhandled-rejection";
  }
  if (mechanism.includes("onerror")) {
    return "window-error";
  }
  if (mechanism.includes("on_request_error") || mechanism.includes("nextjs")) {
    return "next-server";
  }
  return "other";
}

export interface SourceRateLimiter {
  allow: (source: SentryEventSource) => boolean;
}

/**
 * Allows at most `limit` events per source in any sliding window of `windowMs`. In the browser
 * there is one per page load, so an error thrown in a render or timer loop cannot flood Sentry.
 */
export function createSourceRateLimiter(
  limit: number,
  windowMs = 60_000,
  now: () => number = Date.now
): SourceRateLimiter {
  const sent = new Map<SentryEventSource, number[]>();
  return {
    allow(source) {
      const at = now();
      const recent = (sent.get(source) ?? []).filter((time) => at - time < windowMs);
      if (recent.length >= limit) {
        sent.set(source, recent);
        return false;
      }
      recent.push(at);
      sent.set(source, recent);
      return true;
    },
  };
}

/**
 * The `beforeSend` hook: scrub, enforce the size cap, then the per-source rate cap. Only events
 * that pass all three are counted against the cap. The envelope guard checks the size again
 * after the SDK adds its own metadata.
 */
export function createBeforeSend(
  rateLimiter: SourceRateLimiter,
  buildSide: SentryBuildSide = "client",
  maxEventBytes = SENTRY_MAX_EVENT_BYTES
) {
  return (event: Event): ErrorEvent | null => {
    const source = eventSource(event);
    const scrubbed = scrubEvent(event, maxEventBytes, buildSide);
    if (!(scrubbed && rateLimiter.allow(source))) {
      return null;
    }
    return scrubbed;
  };
}
