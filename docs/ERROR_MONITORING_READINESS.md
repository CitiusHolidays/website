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
runs one scrubber (`src/lib/observability/sentry/scrub.ts`) as `beforeSend`. Boundaries keep their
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

### Same-origin tunnel and CSP

The browser posts envelopes to `/monitoring` on this site (`src/app/monitoring/route.ts`), so the
Content Security Policy keeps `connect-src 'self'` and lists no Sentry origin. The route answers
404 unless a DSN is configured, forwards only to the configured DSNs, caps bodies at 64 KiB, and
adds nothing from the visitor's request: no cookies, IP address, referrer, or request headers
(the scrubbed event itself still carries the user agent). `/monitoring` is outside the `/portal`
proxy matcher and no other route uses it.

The SDK's managed tunnel (`tunnelRoute`) is turned off: it is deprecated in Sentry 11 and its
forwarder passes the client IP and referrer to Sentry.

## Privacy policy (redaction policy `2026-12-06.1`)

Sentry 11 removed `sendDefaultPii`; its replacement, `dataCollection`, collects cookies, headers,
query strings, and user details by default. Every `dataCollection` setting is turned off except the
`user-agent` request header. On top of that, the scrubber:

- drops `request.data`, `request.cookies`, `request.query_string`, `request.env`, and every header
  except `user-agent`;
- drops `user`, `server_name`, `extra`, `modules`, `threads`, and spans; keeps only the `app`,
  `browser`, `nextjs`, `os`, `react`, `runtime`, and `trace` contexts, and only their scalar values;
- strips query strings and fragments from every URL, including stack-frame file names (which are
  otherwise left exact so private source maps still match);
- redacts emails, phone numbers, passport-like document numbers, long digit runs, IP addresses,
  bearer tokens and JWTs, secret assignments, and Convex document ids in messages, exception values,
  tags, fingerprints, and breadcrumb messages;
- drops breadcrumb `data` and console breadcrumb text, keeps the last 30 breadcrumbs, five
  exceptions, and 50 frames per exception, and drops local variables and source context lines;
- caps an event at 16 KiB: an oversized event loses its breadcrumbs, then all but the newest
  exception and its last 20 frames, and is dropped if still too large;
- stamps every event with the `redaction_policy_version` tag.

Each page (and each server instance) sends at most 10 events per minute per source
(`next-server`, `react-boundary`, `window-error`, `unhandled-rejection`, `other`). Every error that
passes is sent (`sampleRate` 1). Tracing, transactions, sessions, Session Replay, the Feedback
widget, profiling, client reports, and cron monitors are off. `ignoreErrors` covers only the benign
ResizeObserver loop notice; `denyUrls` drops errors from browser extensions.

## Owner steps before Preview

1. Create one Sentry project for the website. Turn on the server-side Data Scrubber and **Prevent
   storing IP addresses**, and set event retention to 30 days (or record the plan's actual value
   in the readiness file).
2. Name the cost, privacy, operations, and incident owners in the readiness file. The status then
   moves to `preview_configuration_ready`.
3. Set `NEXT_PUBLIC_SENTRY_DSN` and `SENTRY_DSN` in **Vercel Preview only**. Optionally add
   `SENTRY_AUTH_TOKEN` (a project-scoped release token), `SENTRY_ORG`, and `SENTRY_PROJECT` for
   private source maps, and `SENTRY_SYNTHETIC_CHECK_SECRET` (32+ random characters) for the server
   check.
4. Turn on Exception Reporting for the Convex Preview deployment in the Convex dashboard (Pro).
5. Add a Sentry alert rule that notifies the incident owner.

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
| `provider-alert` | Confirm the alert rule from step 5 delivered for one of the events above. |

The Preview exercise must also show, in the stored events, that redaction, the size and rate caps,
the `redaction_policy_version` tag, the environment and release, and the source-map policy behave
as described here, and that the stored events carry no IP address. Monitoring is observation only:
it never authorizes a code change, database mutation, deployment, self-healing action, or external
message.

Production activation — setting the DSNs in Vercel Production and turning on Convex Production
exception reporting — a Production canary, bounded monitor reads, and proof that an error stopped
recurring remain separate approval and evidence gates.
