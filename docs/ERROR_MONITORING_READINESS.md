# Error-monitoring readiness

Sentry is the selected provider and is wired into the website, but it is **off until a DSN is
configured**. With no DSN, nothing loads, nothing is sent, and the build is unchanged. The
authoritative state is
[`config/release/error-monitoring-readiness.json`](../config/release/error-monitoring-readiness.json):
`ownership_required` — provider (`@sentry/nextjs` 11.23.0) and policy are chosen, the four owners
are not yet named, and nothing has been verified on Preview. No Sentry project, DSN, alert, or
Production monitor exists because of this repository change.

## What is wired

| Source | Captured by | Code |
| --- | --- | --- |
| Next server errors (Node and edge) | `onRequestError` → `captureRequestError` | `src/instrumentation.ts` |
| React error boundaries | `useReportBoundaryError` in every `error.js`/`error.tsx` and `global-error.js` | `src/lib/observability/reportBoundaryError.ts` |
| `window.onerror` | Sentry browser global handlers | `src/instrumentation-client.ts` |
| Unhandled Promise rejections | Sentry browser global handlers | `src/instrumentation-client.ts` |

Every runtime takes its options from one builder (`src/lib/observability/sentry/options.ts`) and
runs one scrubber (`src/lib/observability/sentry/scrub.ts`) as `beforeSend`. Because the SDK
still adds to the event after `beforeSend` (its integration and package lists, and the envelope's
`trace` header), every runtime also runs an envelope guard
(`src/lib/observability/sentry/envelope.ts`) on the SDK's `beforeEnvelope` hook: it keeps one
scrubbed error event and drops every other item (sessions, client reports, attachments,
transactions, spans, replays, logs), reduces the envelope headers to `dsn`, `event_id`,
`sent_at`, and `sdk`, and enforces the 16 KiB cap on the serialized envelope that is actually
sent. `realSdk.test.ts` runs the real SDK in browser, Node, and edge builds to prove it. Boundaries keep their
existing UI, copy, and authorization behavior; the Staff Workspace boundaries do not report
expected forbidden or missing-record outcomes. A boundary error that carries a server `digest` is
not reported again from the browser, because the server already reported the original.

The browser SDK loads as a separate chunk after the page starts, so it never blocks hydration. An
error thrown before that chunk arrives is not captured.

**Convex:** no Convex code was added. Convex function errors are reported by the Convex
dashboard's Exception Reporting integration with Sentry (Convex Pro plan), configured per
deployment by an owner.

## Configuration

All keys are optional. See [`.env.example`](../.env.example) and
[`config/environment.manifest.json`](../config/environment.manifest.json).

| Key | Scope | Effect |
| --- | --- | --- |
| `NEXT_PUBLIC_SENTRY_DSN` | browser | Turns on browser capture. Public by design. |
| `SENTRY_DSN` | Next server | Turns on server and edge capture. Set both DSNs together. |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | build | All three: client source maps are generated, uploaded privately, then deleted from the build output. Any missing: no source maps are generated or uploaded. |
| `SENTRY_SYNTHETIC_CHECK_SECRET` | Next server | Preview or development only. Enables the synthetic `next-server` route. Never set in Production. |

Environment comes from `VERCEL_ENV` (`production`, `preview`, else `development`). The release is
the exact build revision (`CITIUS_BUILD_REVISION` or `VERCEL_GIT_COMMIT_SHA`). A malformed DSN
turns monitoring off with a build warning instead of failing the build.

One DSN parser (`parseSentryDsn` in `src/lib/observability/sentry/policy.mjs`) serves build
validation, `Sentry.init`, and the tunnel allowlist, so all three hold the same canonical string.
It accepts only `http(s)://<public key>@<DNS host>[:port]/[path/]<numeric project id>` and
refuses anything the SDK would reject or quietly rewrite: a password, a query or fragment, a
non-numeric project id, an upper-case host, an out-of-range or default port (`:443` on `https`),
or a dot path segment. The host must be a DNS name whose last label has a letter, so IP addresses
in any form (`127.0.0.1`, `127.1`, `[::1]`) and non-hosts like `example.123` are refused; a
self-hosted Sentry needs a DNS name. The rebuilt DSN must also come back from `new URL()`
unchanged. A refused DSN is never published to the browser.

### Same-origin tunnel and CSP

The browser posts envelopes to `/monitoring` on this site (`src/app/monitoring/route.ts`), so the
Content Security Policy keeps `connect-src 'self'` and lists no Sentry origin. The route is not a
pass-through. It:

- answers 404 unless `NEXT_PUBLIC_SENTRY_DSN` is configured, and relays only envelopes whose
  header names that browser DSN (403 for any other project, including the server DSN; 400 for a
  missing or malformed DSN);
- reads at most 64 KiB, with or without a `Content-Length` header (a declared length over the
  cap is refused with 413 before reading; an undeclared body is capped while streaming), and
  gives up with 408 if the body has not arrived within 5 seconds;
- parses the envelope and keeps only the first item of type `event`: attachments, sessions,
  client reports, transactions, replays, and every other item type are dropped, and an envelope
  with no error event left is refused with 400;
- runs the shared scrubber on that event again on the server, builds a fresh envelope with only
  the `dsn`, `event_id`, `sent_at`, and `sdk` headers, and refuses with 413 if the bytes it would
  send exceed 16 KiB after trimming;
- posts with `redirect: "error"` and a 10-second timeout, passes Sentry's status, `Retry-After`,
  and `X-Sentry-Rate-Limits` back, and adds nothing from the visitor's request: no cookies, IP
  address, referrer, or request headers (the scrubbed event itself still carries the user agent).

A browser DSN is public by design: anyone can read it from the page and post to Sentry directly,
bypassing this route, so the relay is a privacy filter for this site's own traffic, not an access
control. Abuse of the project is bounded by Sentry's per-project rate limits and spike protection
(owner step 2 below). `/monitoring` is outside the `/portal` proxy matcher and no other route uses
it.

The SDK's managed tunnel (`tunnelRoute`) is turned off: it is deprecated in Sentry 11 and its
forwarder passes the client IP and referrer to Sentry.

## Privacy policy (redaction policy `2026-12-07.1`)

Sentry 11 removed `sendDefaultPii`; its replacement, `dataCollection`, collects cookies, headers,
query strings, and user details by default. Every `dataCollection` setting is turned off except the
`user-agent` request header. On top of that, the scrubber builds a new event from allowlists
rather than deleting known-bad fields, so a field a later SDK adds is dropped by default:

- the event keeps only its exception, message, level, breadcrumbs, allowlisted contexts and tags,
  request method, sanitized URL and `user-agent`, fingerprint, source-map debug images,
  identifiers (`event_id`, release, dist, environment, platform), timestamp, and the SDK name and
  version; `user`, `server_name`, `extra`, `modules`, `threads`, spans, the SDK's integration and
  package lists, and every other field are dropped;
- every event, from the SDKs and through the tunnel, carries `sdk.settings.infer_ip: "never"`, so
  Sentry does not attach the sender's IP address;
- contexts and tags are allowlisted per key, and each kept value is checked for its expected shape
  and redacted: `app` (`app_memory`, `app_start_time`), `browser` and `os` (`name`, `version`),
  `nextjs` (`request_path`, `route_type`, `router_kind`, `router_path`, paths without queries),
  `react` and `runtime` versions, and `trace` (`span_id`, `trace_id` as hex ids only); tags
  `boundary`, `source`, and `turbopack`, plus the `redaction_policy_version` tag on every event;
- stack frames keep exact file paths only for recognized Next.js build assets, without a query,
  so private source maps still match: client chunks (`/_next/static/...`) everywhere, and server
  chunks (`app:///_next/server/...`, as the server SDK rewrites the `.next` path) only on the
  Node and edge SDKs' own capture path, never through the browser or the tunnel; every other path
  and every function and module name is sanitized like free text; debug images are kept only as
  `{code_file, debug_id, type: "sourcemap"}` for those same build assets;
- strips query strings and fragments from absolute, relative, and document-relative URLs, both in
  URL fields and inside free text such as messages and exception values. In free text, a `#`
  attached to a word or path (`profile#Priya-Sharma`) starts a fragment that is removed; a token
  that starts with `#`, like React's `error #418`, is kept unless it carries parameters
  (`#access_token=...`);
- every free-text pattern runs in linear time, because the tunnel feeds it text from the open
  internet;
- redacts emails, phone numbers, passport-like document numbers, long digit runs, IP addresses,
  bearer tokens and JWTs, secret assignments, and Convex document ids in messages, exception values,
  tags, fingerprints, and breadcrumb messages;
- keeps only navigation breadcrumbs (`from` and `to` paths, no query) and the site's own
  `citius.*` breadcrumbs; `ui.*` (DOM click and input) breadcrumbs, which describe the element
  touched including its `aria-label`, are dropped here and are not even recorded, because the
  browser's breadcrumbs integration runs with `dom: false` (as are console, fetch, XHR, and the
  SDK's own breadcrumbs);
- keeps the last 30 breadcrumbs, five exceptions, and 50 frames per exception, and drops local
  variables and source context lines;
- caps an event at 16 KiB: an oversized event loses its breadcrumbs, then all but the newest
  exception and its last 20 frames, and is dropped if still too large. The envelope guard applies
  the cap again to the serialized envelope after the SDK's own enrichment.

Each page (and each server instance) sends at most 10 events per minute per source
(`next-server`, `react-boundary`, `window-error`, `unhandled-rejection`, `other`). Every error that
passes is sent (`sampleRate` 1). Session Replay, the Feedback widget, profiling, client reports,
browser session tracking, and cron monitors are off.

Tracing is off by omission: neither `tracesSampleRate` nor `tracesSampler` is set, so the SDK
never samples a span, even when an incoming `sentry-trace`/`baggage` header says the parent was
sampled. (`tracesSampleRate: 0` would not do this: it turns tracing on and honors a sampled
parent.) `traceLifecycle` is `"static"` so the server SDK does not add its span-streaming
integration, `tracePropagationTargets` is empty, `beforeSendTransaction` drops any transaction,
and the envelope guard drops any span or transaction item that still appears. A real-SDK test
checks this on Node and edge with an incoming sampled trace. `ignoreErrors` covers only the benign
ResizeObserver loop notice; `denyUrls` drops errors from browser extensions.

## Owner steps before Preview

1. Create one Sentry project for the website. Turn on the server-side Data Scrubber and **Prevent
   storing IP addresses**, and set event retention to 30 days (or record the plan's actual value
   in the readiness file).
2. In the same project, set a per-key rate limit on the browser DSN's client key and turn on
   spike protection. The browser DSN is public, so these, not the tunnel, bound how much anyone
   can send to the project.
3. Name the cost, privacy, operations, and incident owners in the readiness file. The status then
   moves to `preview_configuration_ready`.
4. Set `NEXT_PUBLIC_SENTRY_DSN` and `SENTRY_DSN` in **Vercel Preview only**. Optionally add
   `SENTRY_AUTH_TOKEN` (a project-scoped release token), `SENTRY_ORG`, and `SENTRY_PROJECT` for
   private source maps, and `SENTRY_SYNTHETIC_CHECK_SECRET` (32+ random characters) for the server
   check.
5. Turn on Exception Reporting for the Convex Preview deployment in the Convex dashboard (Pro).
6. Add a Sentry alert rule that notifies the incident owner.

## Preview verification gate

The readiness parser refuses `preview_verified` unless evidence embeds the complete
approved-target binding: exact 40-character revision, frontend origin, Convex origin and source
hash, deployment-bound target ID, and an explicit Preview target class. It also requires one safe
synthetic check for each source:

| Check | How to trigger on the approved Preview |
| --- | --- |
| `next-server` | `POST /api/monitoring/synthetic-error` with header `x-citius-synthetic-check: <SENTRY_SYNTHETIC_CHECK_SECRET>`. The route is a 404 unless `VERCEL_ENV` is `preview` or `development`, the secret is 32+ characters and matches, and a server DSN is set, so it cannot fire in Production. |
| `window-error` | In the browser console: `setTimeout(() => { throw new Error("Citius synthetic window-error check"); })` |
| `unhandled-rejection` | In the browser console: `Promise.reject(new Error("Citius synthetic unhandled-rejection check"))` |
| `react-boundary` | No trigger is built. Choose a reviewed way to make a boundary render on Preview, or record the gap. |
| `provider-alert` | Confirm the alert rule from step 6 delivered for one of the events above. |

The Preview exercise must also show, in the stored events, that redaction, the size and rate caps,
the `redaction_policy_version` tag, the environment and release, and the source-map policy behave
as described here, and that the stored events carry no IP address. Monitoring is observation only:
it never authorizes a code change, database mutation, deployment, self-healing action, or external
message.

Production activation — setting the DSNs in Vercel Production and turning on Convex Production
exception reporting — a Production canary, bounded monitor reads, and proof that an error stopped
recurring remain separate approval and evidence gates.
