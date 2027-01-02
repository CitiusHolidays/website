# CRM interaction tests

The signed-in CRM specs in `e2e/specs` are written once, for `@playwright/test`, and run in two places:

- **In memory** (`bun run test:crm-flows`): almost all of them, on the real screens and the real Convex
  functions, with every screen drawn by a real layout engine. No browser, backend or secret.
- **In a real browser** (`bun run test:e2e:signed-in`): the few that need one.

`agent-browser` navigation smoke (`bun run smoke:browser`) checks that routes render for each role
without clicking forms. None of these replace the `bun run test` contract suites or the Convex policy tests.

Strict commands are authenticated evidence commands and fail before browser launch when credentials,
seed inputs, target classification, or the explicit frontend URL are unsafe. `test:e2e:optional` is
the skip-friendly discovery command and cannot be cited as authenticated proof. No Production E2E
provisioning is allowed.

## Commands

| Command | What it runs |
|---------|----------------|
| `bun run test` | Unit + contract tests (Playwright specs excluded) |
| `bun run test:local` | Target-neutral tests, then strict authenticated Playwright |
| `bun run test:flows` | Tier 1 Staff flows on the real screens + real Convex functions in warm multi-worker `happy-dom` pool |
| `bun run test:flows -- --browser` | Tier 2 Staff flows in `blood-browser` (real layout + PNG screenshots) over a loopback `convex-test` bridge |
| `bun run test:backend-records` | Accepts what changed in who may call the backend, what it changes and what it answers. Prints every accepted line, and first of all who is newly let in: read it before you commit |
| `bun run test:screen-records` | The same for the buttons each role sees, every cell an Admin sees in the lists, what each opened record says to Admin and to Operations, and what each staff form sends for every choice in it |
| `bunx vitest run --config vitest.flows.config.mts` | Vitest fallback runner for the same `src/flows/*.flow.tsx` suite |
| `bun run test:crm-flows` | The signed-in specs in memory, and the layout of every screen they open; CI requires it |
| `bun run test:e2e:signed-in` | The specs that need a real browser, on their own throwaway backend and build; CI requires it |
| `bun run test:layout` | Every public page in a real browser at 390 and 1440 pixels, and every public button and link; CI requires it |
| `bun run test:e2e` | All Playwright specs in strict mode |
| `bun run test:e2e:optional` | Skip-friendly discovery; never authenticated proof |
| `bun run test:e2e:critical` | `@critical` tag only |
| `bun run test:e2e:smoke` | `@smoke` tag only |
| `bun run test:e2e:workflow` | `@workflow` tag only |
| `bun run test:e2e:cleanup -- --run-id <uuid>` | Resume bounded cleanup for one interrupted non-production run |
| `E2E_STRICT=1 bunx playwright test e2e/specs/staff-workspace-performance.spec.ts` | Strict authenticated cold/warm Staff Workspace budgets |
| `bun run performance:staff:collect` | Strict revision-bound Staff performance evidence bundle |
| `bun run smoke:browser:public` | Strict credential-free public navigation smoke |
| `bun run smoke:browser:authenticated` | Strict session-backed Staff smoke; any selected skip fails |
| `bun run smoke:browser` | Optional all-case discovery, including record-URL cases |
| `bun run browser:evidence:preview-public -- --base-url https://... --target-id preview-...` | Revision-bound credential-free Preview public evidence |

Tags: `@critical`, `@smoke`, `@workflow`, `@performance`.

`@mobile-quality` runs all eleven seeded Staff profiles at 390x844, checks the role route, horizontal
overflow, mobile navigation focus restoration, account-menu focus restoration, and the Sales Query
primary/More action contract. A missing disposable Sales Query is reported as a product-precondition
skip rather than silently counted as executed action proof.

## Flows without a live backend (Tier 1 & Tier 2)

Every flow is authored once in `src/flows/<name>.flow.tsx` using `defineFlow()`, `openOffice()`,
`office.workAs()`, `page.press()`, `page.fill()`, `page.formCloses()`, and `page.frame()`, and runs
against the real React Staff Workspace screens wired to the real Convex functions on an in-memory
`convex-test` database — with no sign-in, no live Convex backend, and every external `fetch` refused.

- **Tier 1 (default — max speed):** `bun run test:flows` runs all discovered flows across a warm
  multi-worker Bun IPC pool using `happy-dom`, `NODE_ENV=production`, table-level reactive Convex
  invalidation, batched `setImmediate` lost-update emulation on writes, and per-step DOM state
  frames. Pass `--workers N`, `--filter <text>`, or `--repeat N` for scaled stress runs.
  Walks never wait by the computer's clock (`src/flows/pageClock.ts`); `--slow` holds every answer and
  all late code back, and must give the same answers.
  (`bunx vitest run --config vitest.flows.config.mts` remains available as a Vitest runner.)
- **Tier 2 (real layout + PNG screenshots):** `bun run test:flows -- --browser` (or
  `FLOW_BROWSER=blood bun run test:flows`) bundles `<PortalShell><PortalWorkspace /></PortalShell>`
  in memory, binds an ephemeral loopback `convex-test` RPC bridge on `127.0.0.1` (OS-assigned port),
  and drives the flows that open their pages with `openOffice` in `blood-browser` over CDP with real PNG screenshot capture at
  every `page.frame()` call (`--screenshots-dir <dir>` to persist PNGs). If `blood-browser` is not
  installed, the command exits with an install hint; CI `quality:target-neutral` never requires it.

`staffControls.flow.tsx` presses what is no form of its own: menus, questions, busy buttons, refusals.
`everyStaffForm.flow.tsx` also presses each save twice while the backend is slow. A new staff form or a
new list needs nothing in either: the form list fails until the form is named, and the lists are read
from the menu.

When a step times out waiting for a control, a form closing, or the screen settling, the failure
prints the current screen text and every backend failure recorded behind it (assertion failures
after steps report through `expect`). Real sign-in, live network transport, and browser/device
matrix coverage still belong to Playwright. These flows run in the target-neutral quality gate, and
`Hosted Quality` has an optional job that draws all of them and keeps the pictures (`older-flow-pictures`). The signed-in check
below is separate and covers every page and role.

## The signed-in check

Both parts use the staff profiles and the same small made-up company
(`config/e2e/signed-in/company.ts`). Neither needs a secret or a running server, and neither retries.
In CI, `.github/workflows/signed-in-crm.yml` runs them as six jobs: two halves of the flows, the real
browser, two halves of every page as every role, and the performance budgets. `Hosted Quality` calls
it, and `Required quality` fails unless all six passed.

### In memory: `bun run test:crm-flows`

A new spec file in `e2e/specs` runs here without being named anywhere. `src/flows/browser` stands in for
`@playwright/test`: it mounts the app's own pages and layouts in `happy-dom` (also the frame and style
sheet of one area, such as `src/app/portal/operations/layout.tsx`), calls the real Convex
functions through `convex-test` and the app's own `/api` handlers, and keeps the time itself, so waiting
costs nothing. That time stands still while the app loads more of its code. What is visible is worked
out from the compiled Tailwind styles for the window's width.

| Option | What it does |
|---|---|
| `--filter <pattern>` | Only flows whose `file › name` matches |
| `--list` | Names every flow with its time |
| `--shard 1/2` | One part of the flows, as CI runs them |
| `--pictures <folder>` | Saves a PNG of each page and of each `screenshot()` a spec asks for |
| `--no-layout` | Leaves the layout check out |
| `--repeat <n>`, `--workers <n>` | Runs everything n times; processes side by side |

**The layout check** has `blood-browser` (pinned in `bun.lock`) draw every screen the flows were on, at
its own width, with the app's real styles. It fails when something covers a button, link or field, when
the page is wider than its window, and when words run past the edge outside anything that scrolls. The
shell clips what is too wide, so the page's own scroll width never shows that last one. It also fails for words
over words, words that nobody can see, words that are cut off and two small buttons side by side. Those
rules (`e2e/helpers/layoutRules.ts`) are the ones `bun run test:layout` holds the public pages to. The
screens are drawn in the app's own fonts, which come with `bun install`, so every machine sees one width.
`journeys/everyLayout.spec.ts` opens what no other flow opens on a phone: records, their menus and edit forms.

CI keeps the pictures of each run for download (`crm-pictures-1` and `-2`), on success as well.

The functions run in Bun, which has more than Convex has. While one without `"use node"` runs, the names
Convex lacks are gone: `Buffer`, `setImmediate`, `queueMicrotask`, `window`, all of `process` but `env`,
Node's modules through `require`, and code made from text. `setTimeout`, `setInterval` and `fetch` fail in
queries and mutations. The list in `src/flows/browser/convexRuntime.ts` was read from a local backend of
the version CI uses. A new backend version needs a new look.

It cannot see the following, and the real browser part or another check covers it:

- the page as the server draws it, which can fail on `window` or differ from the browser's;
- `import` of a Node module into a function without `"use node"`: the push to a real backend refuses it;
- the page before React has started, real sign-in, a live connection and files in Convex storage;
- `__dirname`, `module` and `exports` in a function, which Bun gives each file and Convex does not. Nothing
  here catches these;
- where a pop-up or a short message opens, because the app measures that itself while it runs;
- parts cut off by `clip-path`, and whether a picture or a PDF is really drawn;
- the production build and the React Compiler's output.

### In a real browser: `bun run test:e2e:signed-in`

Starts an empty Convex backend, pushes this checkout's functions, builds the app for production, seeds,
signs in as every profile, runs the specs and stops only what it started. It needs Node 22 or 24. It
picks free ports, builds in `.scratch/signed-in-crm` and ignores the checkout's `.env` files, so a dev
server beside it is safe. One run at a time per checkout.

| Option | What it does |
|---|---|
| `--part browser` | The specs below except the next two |
| `--part pages` | `journeys/serverPages.spec.ts` by itself. It loads about 260 addresses, so CI runs it in halves (`--shard 1/2`) |
| `--part budgets` | `staff-workspace-performance.spec.ts` by itself, because its numbers need the machine alone |
| `--grep <text>`, `--workers <n>` | Passed to Playwright. `--grep` runs any spec, also those that run in memory |
| (no `--part`) | `browser` and `pages` together |
| `--serve` | Starts everything, prints the address and the password file, and waits for Ctrl+C |

`config/e2e/signed-in/realBrowserSpecs.ts` lists the specs and the reason for each:

| Spec | Why it needs a browser |
|---|---|
| `auth-smoke` | Real sign-in for every role, and sign-out |
| `customer-account-layout` | How a customer's own pages are drawn, at 390 and 1440 pixels |
| `customer-account-confirmed-trip`, `customer-and-recovery` | A customer's own sign-in and page, and the real reset email |
| `journeys/earlyTap`, `journeys/newButtons` | A press before React has started the server's page |
| `journeys/serverPages` | Every page and tab, as every role that has it, opened by its address as the server drew it |
| `sacred-bharat-guest-merge` | What a guest's own browser keeps, and a customer's sign-in |
| `journeys/bell` | Where a pop-up opens, from the real layout |
| `live-connection` | One person saves and another's open page changes |
| `passport-upload`, `tour-photos` | Files to Convex storage, which refuses some that `convex-test` accepts |
| `staff-workspace-performance` | Bytes and times of the production build |

- **The backend program** comes from `CONVEX_LOCAL_BACKEND`, the Convex CLI's own cache, or a download
  from the official release, checked against a pinned SHA-256 (Linux x64 only so far). On a Mac, run
  `bunx convex dev` once so the CLI installs it.
- A failure in CI keeps its traces, screenshots and server logs for seven days.
- **After changing `convex/`, `package.json` or `bun.lock`** the command stops at once and prints the
  fingerprint to write in `convex/e2eDeploymentIdentity.ts`.

### What finds new work by itself

- **Any page error, logged error or server error** fails the spec that met it (`e2e/helpers/faults.ts`).
- **A new button** needs nothing: the button specs find it, press it and fail with its name when
  nothing happens. They leave out buttons that save with one press, such as Approve (`WRITES` in
  `e2e/helpers/everyButton.ts`), and fail on one until `SAVED_BY` or, for a plain "Save", `SAVED_IN` in
  `e2e/helpers/savingButtons.ts` names the spec that presses it.
- **A spec** that is empty, holds its tests in a comment, or whose name does not end in `.spec.ts`, fails
  the run.
- **A new page** is opened by its address in the real browser, as every role with it in its menu, and so
  is each of its tabs (`data-tab-id`). A page with an id in its address needs a line in
  `serverPages.spec.ts` that says which list has one. In memory the page is opened and all its buttons
  pressed, and those of its first record. The sidebar spec then fails until the page has a record in
  `config/e2e/signed-in/company.ts` and a line in `e2e/helpers/companyRecords.ts`.
- **The Operations area** has one menu line for three views and a page for each trip.
  `journeys/tripButtons.spec.ts` presses those, and what each step of a trip opens, as every role and on a
  phone. `serverPages.spec.ts` opens them by address, and sees that the pages from before Operations are in
  no menu and lead on to the new ones.
- **A new "New ..." button** needs a line in `e2e/helpers/newButtons.ts`, and a new line of a list's More
  menu one in `e2e/helpers/listMenus.ts`: they say what must open.
- **What is drawn wrongly** (too wide, cut off, covered, words over words or not to be seen, too small
  to press) is looked for from the top of a page to its foot, and fails with its name. The faults of today
  are in `e2e/layout`, each with its reason: `known-crm-faults.json` for the CRM, with the flow that shows
  it, and `known-faults.json` for the rest. One that is mended has to leave its list. Lower the number in
  `src/flows/browser/layoutCheck.test.ts` or `e2e/public/layoutRules.spec.ts` with it.
- **What a role should see** is read from the app's own menu and permission tables, so the journeys
  prove that buttons work, not that a role has the right ones. The `*permissions*` tests own that.

In neither part:

| Spec | Why |
|---|---|
| `e2e/public/instant-navigation.spec.ts`, `public-interface-accessibility.spec.ts` | Need no sign-in, and their pilgrimage pages read the live blog, an outside service |

## Local acceptance does not require a hosted Preview

Use the local app and an isolated loopback backend for authenticated E2E work. Hosted Preview
deployment, Vercel access and Preview credentials are optional for a separately requested hosted
check. They are not prerequisites for local acceptance. A local pass proves the tested revision
and local configuration; it does not prove production configuration or delivery.

Use an empty, task-owned data directory or an existing verified synthetic-only backend. Never
start an unclassified database or copy real business data into it. Keep provider keys out of this
target, and verify outbound email is unavailable before the test-only seed. Reuse authorized local
backend credentials and designated test settings; do not generate access keys as a setup shortcut.

For a standalone loopback backend, set `CONVEX_SELF_HOSTED_URL` and the existing
`CONVEX_SELF_HOSTED_ADMIN_KEY` in the ignored local test environment. The self-hosted URL and
`NEXT_PUBLIC_CONVEX_URL` must name the same loopback origin; `NEXT_PUBLIC_CONVEX_SITE_URL` names
that backend's loopback HTTP-actions port. Local assertions use this binding directly without a
cloud project lookup. For a CLI-managed local backend, use `E2E_CONVEX_DEPLOYMENT=local`.
Cloud deployment names and the `dev` alias are not local E2E assertion targets.

Start Next separately against those URLs, bind both listeners to loopback, and follow the
development target setup below. The exact revision, backend source fingerprint, target manifest,
seed ownership and cleanup checks apply locally. None requires a hosted Preview.

## Local setup

1. Start app + Convex dev (`bun run dev:all`).
2. Add to the selected **development Convex deployment** and **`.env.local`**:

   | Variable | Where | Value |
   |----------|--------|--------|
   | `E2E_SEED_SECRET` | Convex + `.env.local` | Any long random string you choose |
   | `E2E_STAFF_PASSWORD` | Convex + `.env.local` | Shared test password (min 8 chars) |
   | `E2E_PROVISIONING_TARGET` | Convex + `.env.local` | `development` locally; `preview` only for an isolated Preview |
   | `E2E_TARGET_ID` | Convex + `.env.local` | `development-local*` for loopback, or `preview-<Convex deployment name>-*`, approved below `.scratch/e2e` |
   | `E2E_TARGET_REVISION` | `.env.local` only | Exact local development revision reported by the Next identity endpoint; Vercel Preview proves its side with `VERCEL_GIT_COMMIT_SHA` |
   | `E2E_TARGET_MANIFEST` | Local shell only | Optional path below `.scratch/e2e`; defaults to `.scratch/e2e/approved-targets.json` |
   | `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local` | Site URL for that same non-production Convex deployment |
   | `BROWSER_SMOKE_BASE_URL` | `.env.local` | Loopback URL for development; explicit non-loopback HTTPS URL for Preview |

3. Create `.scratch/e2e/approved-targets.json` with the exact frontend/Convex origin pair. This
   ignored, locally reviewed manifest is mandatory for every authenticated or Preview-evidence run:

   ```json
   {
     "schemaVersion": 3,
     "targets": [
       {
         "convexSiteOrigin": "http://localhost:3210",
         "convexSourceHash": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
         "frontendOrigin": "http://localhost:3000",
         "id": "development-local",
         "revision": "0123456789abcdef0123456789abcdef01234567",
         "target": "development"
       }
     ]
   }
   ```

4. Run tests. Global setup validates every prerequisite, compares both configured origins, the
   exact frontend revision, and the code-baked Convex source fingerprint with the approved manifest,
   independently reads `/api/e2e/identity` from the frontend and the selected Convex backend, calls the protected
   seed endpoint with the same server-configured target ID, and
   aborts on any seed or sign-in failure before specs execute:

   ```bash
   bun run test:local
   # or just interaction layer:
   bun run test:e2e:critical
   ```

Staff emails are in `config/e2e-staff-profiles.json` (`e2e-{role}@citius-e2e.test`). Passwords are never committed.

`E2E_PROVISIONING_TARGET=production`, `VERCEL_ENV=production`, an ambiguous target, a non-loopback
development frontend/Convex site, a loopback/non-HTTPS Preview origin, a dirty/mismatched revision,
or any manifest/runtime identity mismatch is rejected before `.auth` is
created. The Convex seed action independently rejects Production at the backend boundary. The
default worker count is one because profiles share a single isolated non-production fixture set.

## Auth storage

`e2e/global-setup.ts` signs each profile in through `/auth/connect` and writes `e2e/.auth/{role}.json` (gitignored). Specs load these via Playwright `storageState`.

## Matrix

`e2e/registry/portalViews.ts` lists every portal view ID and exact covered role/action cells.
Remaining cells emit explicitly categorized planned-matrix `@smoke` stubs. The evidence reporter
writes passed/failed/skipped totals, exact matrix coverage (views, actions, roles and
role/action/view cells), plus missing-credential, missing-record-URL, product-precondition, and
planned-matrix skip counts to the ignored Playwright result directory.

The strict workflow lane also provisions deterministic, idempotent non-production fixtures for a
distinct leave head, Cement-scoped roles, and an incomplete Proposal. It proves head approval before
HR final approval, exclusion of a non-Cement Query from Sales Cement, and rejection of Send to Sales
until pricing is complete. These fixtures are forbidden in Production by the shared E2E guard.

| View | Spec |
|------|------|
| `queries`, `proposals` | `e2e/specs/critical-path.spec.ts` |
| `accounts-job-cards`, `operations-people` | `e2e/specs/critical-path.spec.ts` |
| `tickets` | `e2e/specs/ticketing-row-edit.spec.ts` |
| `expenses` | `e2e/specs/finance-expense.spec.ts` |
| `employees-on-leave` | `e2e/specs/hr-leave.spec.ts` |
| `settings` | `e2e/specs/admin-settings.spec.ts` |
| `operations-people`, a person without a passport | `e2e/specs/passport-modal.spec.ts` |

The `@performance` spec covers Dashboard navigation to All Sales Queries, Proposals, Job Cards,
Contracting, Finance, and All Tickets with least-privilege Staff roles. Each scenario records cold navigation and a warm navigation after its
tracked preload. The six budgeted metrics are application payload bytes, duplicate subscriptions,
first-content time, logical subscriptions, route-ready time, and route-resource transfer bytes. It
records only privacy-safe subscription names and aggregate numbers, attaches per-scenario JSON to
the Playwright result, and checks the limits in
`config/release/staff-workspace-performance-budgets.json`; it does not persist record IDs or
provider payloads. See [`docs/STAFF_WORKSPACE_PERFORMANCE.md`](STAFF_WORKSPACE_PERFORMANCE.md) for
the baseline, dependency-closure freshness rule, and replacement review procedure. Replacing the
baseline requires a fresh strict authenticated run, exact revision/fingerprint, privacy review,
source-closure review, and written budget justification.

`performance:staff:collect` validates the exact non-production frontend revision and Convex
deployment-source fingerprint binding
before launching a browser, requires a clean checkout matching that deployed revision, binds all
sixteen median and p95 samples from five isolated trials to it, rejects missing/malformed scenarios,
records browser/cache/fixture and prior-baseline provenance, completes a target-wide cleanup audit,
and writes only the six budgeted aggregate metrics below the ignored Staff performance evidence directory.
It does not replace the checked-in baseline automatically.

`@workflow` delete specs use a Convex developer-authenticated inline query for the traveller
assertion. The old public `crm/e2eAssertions:travellerExists` oracle is now an internal helper and
is not callable by browser clients. The staff/auth seed is an HTTP action protected by the
`x-e2e-seed-secret` header. `E2E_SEED_SECRET` is never placed in a process argument or assertion
payload.

Each strict authenticated run creates a UUID ownership record before its workflow fixtures or browser
mutations. Inserts made by authenticated E2E identities are atomically recorded in
`e2eOwnedRecords`; reusable fixture patches retain their original values in `e2eMutatedRecords`;
names and timestamp prefixes are never delete authority. Global teardown removes only explicit IDs
using a reviewed dependency-order table, restores snapshots, deletes owned storage references, and
fails unless the durable residual count reaches zero. Cleanup is
idempotent. If a process is interrupted, resume it with the non-secret run UUID and
`test:e2e:cleanup`; the UUID is recorded at `.scratch/e2e/active-run.json`. The same server guard
rejects Production and unclassified targets.
Workflow bell rows remain part of the real transaction and are ledger-owned; provider email
scheduling is suppressed only while an authenticated E2E run is active, so browser evidence cannot
send external mail or leave asynchronous delivery-ledger rows.

Reusable staff accounts and deterministic workflow fixtures are target fixtures, not run-owned
records. Seed setup restores their documented preconditions before activating a run. A dedicated
non-production target must deploy the ownership schema/functions before executing this lane;
source tests alone are not cleanup-rehearsal evidence.

After performance collection, the target audit scans the bounded ownership and mutation ledgers for
every run belonging to the approved target, not only the latest run or stored summary counters. Any
older dangling ledger row, incomplete run, actor, import/export artifact, storage reference, or
synthetic Traveller makes the evidence inadmissible until bounded cleanup reaches zero.

Before the first seed write, the runner requires an ignored approved-target manifest that binds the
frontend origin, Convex site origin, exact frontend revision, code-baked Convex deployment-source
fingerprint, target class, and a target ID containing the Convex deployment name. The local runner
recomputes that fingerprint from the deployable Convex source closure before comparing it with the
protected read-only Convex identity endpoint. Cleanup repeats those checks and refuses to contact a
different configured site or source bundle.

## Failure artifacts

Playwright retains trace, screenshot, and video on failure under `.scratch/playwright-results`. Redact logs before sharing; `scripts/browser-smoke.ts` owns the browser-smoke redaction rules.

## Hosted authenticated lane

`Hosted Quality` calls the signed-in workflow above, so a real sign-in is part of every pull
request. It proves the tested revision on a throwaway backend, not production configuration.

The Preview public adapter is separate from `verify:local`, requires an explicit non-production
target ID and non-loopback HTTPS URL, runs no seed/auth setup, and records only the
`preview-public-smoke` release-evidence scope. Production is deliberately not a supported target.

## Related docs

- `docs/BROWSER_SMOKE.md` — navigation-only smoke
- `docs/adr/0005-playwright-crm-interaction-tests.md` — harness decision
