import type { Breadcrumb, Event, Exception, StackFrame } from "@sentry/nextjs";
import { isRuntimeBoolean, isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";
import { SENTRY_MAX_EVENT_BYTES, SENTRY_REDACTION_POLICY_VERSION } from "./policy.mjs";

/**
 * The one write-time scrubber every Sentry runtime (browser, Node, edge) runs in `beforeSend`.
 * See docs/ERROR_MONITORING_READINESS.md for the privacy allowlist it implements: only bounded
 * diagnostics leave the process, and anything that can hold a person's data is dropped or
 * redacted first.
 */

const MAX_TEXT_LENGTH = 1024;
const MAX_SHORT_TEXT_LENGTH = 256;
const MAX_BREADCRUMBS = 30;
const MAX_EXCEPTIONS = 5;
const MAX_FRAMES = 50;
const MAX_TAGS = 30;
const TRUNCATION_MARK = "…[truncated]";

/** Request headers that may leave the process. Everything else, including cookies, is dropped. */
const SAFE_REQUEST_HEADERS = new Set(["user-agent"]);

/**
 * Contexts that describe the runtime, never the person. Only their scalar values are kept.
 * `nextjs` carries the route kind and path of a server error; its path is sanitized like a URL.
 */
const SAFE_CONTEXTS = new Set(["app", "browser", "nextjs", "os", "react", "runtime", "trace"]);

/**
 * Breadcrumb categories whose message is free text written by application or library code.
 * Their messages are dropped entirely; the breadcrumb still records that something was logged.
 */
const MESSAGE_FREE_CATEGORIES = new Set(["console"]);

const ABSOLUTE_URL_QUERY = /\b(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi;
const RELATIVE_PATH_QUERY = /((?:^|[\s("'=])\/[^\s?#"'<>]*)[?#][^\s"'<>]*/g;
const BEARER_TOKEN = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const SECRET_ASSIGNMENT =
  /\b(api[_-]?key|authorization|cookie|passw(?:or)?d|secret|session|signature|token)(["']?\s*[:=]\s*["']?)(?!bearer\b|\[)[^\s"',;&]+/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Convex document ids: lowercase base32, mixing letters and digits.
const CONVEX_ID = /\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{28,40}\b/g;
const LONG_TOKEN = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g;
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

function truncate(value: string, limit: number) {
  return value.length > limit ? `${value.slice(0, limit)}${TRUNCATION_MARK}` : value;
}

function stripUrlQueries(value: string) {
  return value.replace(ABSOLUTE_URL_QUERY, "$1").replace(RELATIVE_PATH_QUERY, "$1");
}

function redactIdentifiers(value: string) {
  return value
    .replace(EMAIL, "[email]")
    .replace(CONVEX_ID, "[id]")
    .replace(LONG_TOKEN, "[token]")
    .replace(DOCUMENT_NUMBER, "[document]")
    .replace(IPV4, "[ip]")
    .replace(GROUPED_PHONE, (match, prefix: string, candidate: string) => {
      const digits = candidate.replace(NON_DIGIT, "").length;
      return digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS ? `${prefix}[phone]` : match;
    })
    .replace(DIGIT_RUN, "[number]");
}

/**
 * Redacts free text: query strings and fragments, bearer and JWT tokens, secret assignments,
 * email addresses, Convex ids, long tokens, document numbers, IP addresses, phone numbers, and
 * long digit runs. The result is bounded in length.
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

/** Drops the query string and fragment of a URL or path, and redacts identifiers in what is left. */
export function sanitizeUrl(value: string) {
  const end = value.search(QUERY_START);
  return truncate(redactIdentifiers(end === -1 ? value : value.slice(0, end)), MAX_TEXT_LENGTH);
}

/**
 * Drops only the query string and fragment. Used for stack-frame and debug-image file names,
 * which must stay byte-exact otherwise so uploaded source maps still match.
 */
function withoutQuery(value: string) {
  const end = value.search(QUERY_START);
  return end === -1 ? value : value.slice(0, end);
}

function scrubFrame(frame: StackFrame): StackFrame {
  return {
    abs_path: frame.abs_path === undefined ? undefined : withoutQuery(frame.abs_path),
    colno: frame.colno,
    debug_id: frame.debug_id,
    filename: frame.filename === undefined ? undefined : withoutQuery(frame.filename),
    function: frame.function === undefined ? undefined : truncate(frame.function, 256),
    in_app: frame.in_app,
    instruction_addr: frame.instruction_addr,
    lineno: frame.lineno,
    module: frame.module,
    platform: frame.platform,
  };
}

function scrubException(exception: Exception, maxFrames: number): Exception {
  const frames = exception.stacktrace?.frames;
  return {
    mechanism: exception.mechanism
      ? {
          handled: exception.mechanism.handled,
          synthetic: exception.mechanism.synthetic,
          type: exception.mechanism.type,
        }
      : undefined,
    module: exception.module,
    stacktrace: frames ? { frames: frames.slice(-maxFrames).map(scrubFrame) } : undefined,
    type: exception.type === undefined ? undefined : truncate(exception.type, 256),
    value: exception.value === undefined ? undefined : redactText(exception.value),
  };
}

function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const keepMessage =
    breadcrumb.message !== undefined &&
    !(breadcrumb.category && MESSAGE_FREE_CATEGORIES.has(breadcrumb.category));
  return {
    category: breadcrumb.category,
    level: breadcrumb.level,
    message: keepMessage ? redactText(breadcrumb.message ?? "", MAX_SHORT_TEXT_LENGTH) : undefined,
    timestamp: breadcrumb.timestamp,
    type: breadcrumb.type,
  };
}

function scrubContexts(contexts: NonNullable<Event["contexts"]>) {
  const kept: NonNullable<Event["contexts"]> = {};
  for (const [name, context] of Object.entries(contexts)) {
    if (!(context && SAFE_CONTEXTS.has(name))) {
      continue;
    }
    const scalars: Record<string, boolean | number | string> = {};
    for (const [key, value] of Object.entries(context)) {
      if (isRuntimeString(value)) {
        scalars[key] =
          key.includes("path") || key.includes("url") ? sanitizeUrl(value) : redactText(value);
      } else if (isRuntimeNumber(value) || isRuntimeBoolean(value)) {
        scalars[key] = value;
      }
    }
    kept[name] = scalars;
  }
  return kept;
}

function scrubTags(tags: NonNullable<Event["tags"]>) {
  const kept: NonNullable<Event["tags"]> = {};
  for (const [key, value] of Object.entries(tags).slice(0, MAX_TAGS)) {
    kept[key] = isRuntimeString(value) ? redactText(value, 200) : value;
  }
  kept.redaction_policy_version = SENTRY_REDACTION_POLICY_VERSION;
  return kept;
}

function scrubRequest(request: NonNullable<Event["request"]>): NonNullable<Event["request"]> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    if (SAFE_REQUEST_HEADERS.has(name.toLowerCase())) {
      headers[name.toLowerCase()] = truncate(value, MAX_SHORT_TEXT_LENGTH);
    }
  }
  return {
    headers,
    method: request.method,
    url: request.url === undefined ? undefined : sanitizeUrl(request.url),
  };
}

/** Byte length of what would be serialized, without SDK-internal metadata that never leaves. */
export function eventByteLength(event: Event) {
  const { sdkProcessingMetadata: _internal, ...sent } = event;
  return new TextEncoder().encode(JSON.stringify(sent)).length;
}

function rebuildEvent<EventType extends Event>(
  event: EventType,
  maxFrames: number,
  maxExceptions: number
) {
  const exceptions = event.exception?.values;
  return Object.assign(event, {
    breadcrumbs: event.breadcrumbs?.slice(-MAX_BREADCRUMBS).map(scrubBreadcrumb),
    contexts: event.contexts ? scrubContexts(event.contexts) : undefined,
    debug_meta: event.debug_meta
      ? {
          images: event.debug_meta.images?.map((image) =>
            "code_file" in image && image.code_file
              ? { ...image, code_file: withoutQuery(image.code_file) }
              : image
          ),
        }
      : undefined,
    exception: exceptions
      ? {
          values: exceptions
            .slice(-maxExceptions)
            .map((exception) => scrubException(exception, maxFrames)),
        }
      : undefined,
    extra: undefined,
    fingerprint: event.fingerprint?.map((part) => redactText(part, MAX_SHORT_TEXT_LENGTH)),
    logentry: event.logentry?.message ? { message: redactText(event.logentry.message) } : undefined,
    message: event.message === undefined ? undefined : redactText(event.message),
    modules: undefined,
    request: event.request ? scrubRequest(event.request) : undefined,
    server_name: undefined,
    spans: undefined,
    tags: scrubTags(event.tags ?? {}),
    threads: undefined,
    transaction: event.transaction === undefined ? undefined : sanitizeUrl(event.transaction),
    user: undefined,
  });
}

/**
 * Scrubs an event in place and returns it, or returns null when it cannot be brought under the
 * size cap. Oversized events lose their breadcrumbs first, then all but the newest exception and
 * the older stack frames; an event still over the cap is dropped, never sent oversized.
 */
export function scrubEvent<EventType extends Event>(
  event: EventType,
  maxEventBytes = SENTRY_MAX_EVENT_BYTES
): EventType | null {
  const scrubbed = rebuildEvent(event, MAX_FRAMES, MAX_EXCEPTIONS);
  if (eventByteLength(scrubbed) <= maxEventBytes) {
    return scrubbed;
  }
  scrubbed.breadcrumbs = undefined;
  if (eventByteLength(scrubbed) <= maxEventBytes) {
    return scrubbed;
  }
  const trimmed = rebuildEvent(scrubbed, 20, 1);
  trimmed.breadcrumbs = undefined;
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
 * that pass all three are counted against the cap.
 */
export function createBeforeSend(
  rateLimiter: SourceRateLimiter,
  maxEventBytes = SENTRY_MAX_EVENT_BYTES
) {
  return <EventType extends Event>(event: EventType): EventType | null => {
    const source = eventSource(event);
    const scrubbed = scrubEvent(event, maxEventBytes);
    if (!(scrubbed && rateLimiter.allow(source))) {
      return null;
    }
    return scrubbed;
  };
}
