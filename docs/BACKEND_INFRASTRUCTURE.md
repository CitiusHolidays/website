# Citius Travel - Backend Infrastructure

## Architecture overview

The application backend is a Convex-first system with Next.js API routes for browser-facing HTTP edges, Better Auth for identity, Resend for email, and Cashfree for payments (trip bookings and staff payment links). The public site, guest account area, and Citius Connect portal share the same Convex deployment.

![Citius runtime trust boundaries](../diagrams/citius-runtime-trust-boundaries.svg)

The Mermaid
[source](../diagrams/citius-runtime-trust-boundaries.mmd), editable
[Excalidraw scene](../diagrams/citius-runtime-trust-boundaries.excalidraw), and
[PNG render](../diagrams/citius-runtime-trust-boundaries.png) are tracked
together. The diagram separates direct authenticated Convex clients from
request-bound Next HTTP edges and does not assert provider configuration or
Production state.

## Core stack

| Area | Technology |
| --- | --- |
| Auth runtime | BetterAuth + `@convex-dev/better-auth` |
| Auth proxy in Next.js | `convexBetterAuthNextJs` helpers |
| App database | Convex tables (`userProfiles`, `staffUsers`, `trips`, `bookings`, CRM tables) |
| Citius Connect backend | Convex CRM modules under `convex/crm/` |
| Portal frontend state | `src/components/portal/usePortalWorkspaceState.ts` |
| Payments | Cashfree |
| Transactional email | Resend |
| CMS content | Sanity |
| Runtime | Bun, Next.js 16, React 19 |

## Important files

- `convex/auth.config.ts`
- `convex/betterAuth/auth.ts`
- `convex/betterAuth/adapter.ts`
- `convex/lib/authSync.ts`
- `convex/authAccountLinking.ts`
- `convex/http.ts`
- `convex/schema.ts`
- `convex/auth.ts`
- `convex/userProfiles.ts`
- `convex/bookings.ts`
- `convex/crm/lib.ts`
- `convex/crm/staff.ts`
- `convex/crm/queryTeamAssignment.ts`
- `convex/crm/proposals.ts`
- `convex/crm/dashboard.ts`
- `convex/crm/activity.ts`
- `convex/crm/notificationSummary.ts`
- `convex/crm/notificationEmails.ts`
- `convex/crm/imports.ts`
- `convex/crm/importActions.ts`
- `convex/crm/commandReceipts.ts`
- `convex/crm/notificationEmailLedger.ts`
- `convex/crm/passengerExportWorkbook.ts`
- `convex/crm/savedViews.ts`
- `convex/crm/tableLayouts.ts`: saved layouts of a list (names of columns, order, sorting), for oneself or, with `manage:staff`, for a role.
- `convex/migrations.ts`
- `src/lib/auth-client.js`
- `src/lib/auth-server.js`
- `src/app/api/create-order/route.ts`
- `src/app/api/verify-payment/route.ts`
- `src/app/api/webhooks/cashfree/route.ts`
- `src/app/api/portal/payment-links/**`
- `src/app/api/portal/files/*`
- `src/app/api/portal/exports/[operationId]/route.ts`

## Data model

### `userProfiles`
- `authUserId`, `email`, `name`, `phoneNumber`, `passportDetailsEncrypted`, `image`
- timestamps: `createdAt`, `updatedAt`
- legacy migration key: `legacyUserId`

### `staffUsers`
- Citius Connect staff identity and role rows, synced by email with Better Auth users.
- Roles drive portal permissions through `convex/crm/lib.ts`.
- Staff rows also store operational profile details used in team pickers, assignment forms, leave routing, and staff workbook sync.
- Correcting a staff email: someone who never verified the old address is invited at the new one straight away. Someone already signing in keeps the old address until the office sends the setup email from Settings; that moves the same account to the new address and removes the old password, Google link, sessions and verification/reset links (`moveSignInToStaffEmail` in `convex/crm/staffPasswordSetup.ts`). If the new address already has a Better Auth account, the staff record is unlinked from the old account and linked to the new address's account, with the onboarding email sent through that account. The old account loses its password, Google link, sessions and verification/reset links too, unless another staff record or an active customer account (entitlement, booking, customer app data, or saved customer profile details) owns it.
- The staff workbook never switches a deactivated person back on. It gives Sales Head and Accounts Head when the sheet says so, and never takes away Admin or Contracting Cement, which it has no words for.

### `trips`
- trip content and pricing (`priceInr`, `priceUsd`)
- capacity (`totalSeats`, `availableSeats`)
- visibility (`isActive`)
- legacy migration key: `legacyTripId`

### `bookings`
- booking linkage (`userId`, `tripId`)
- payment linkage (`providerOrderId`, `providerPaymentId`): the order and payment ids of whichever
  provider took the payment, written under two older names too until those are dropped
  ([Booking provider ids](BOOKING_PROVIDER_IDS.md)). `paymentProvider:
  "cashfree"` marks new rows. The schema from before Cashfree refuses rows with that field, so
  redeploying an older version fails once one exists; undo with a new commit that keeps the schema
  fields ([Going back](BOOKING_PAYMENT_TRANSITIONS.md#going-back))
- status lifecycle (`pending`, `confirmed`, `failed`, `cancelled`, `refunded`)
- timestamps and migration key (`legacyBookingId`)

### CRM tables
- Sales query, proposal, job-card, traveller, passport, visa, ticketing, operations, hotel/rooming, tour-manager, finance, expense, leave, saved-view, and notification data live in Convex CRM tables.
- Attachments use Convex storage IDs and are served through authenticated same-origin portal file routes instead of browser-visible storage URLs.
- Spreadsheet import flows are batch-oriented and do not cap total row count; parser and validator seams are under `src/lib/portal/spreadsheetImports.ts`, `convex/crm/importActions.ts`, and the stable `convex/crm/imports.ts` registration facade. Focused passenger import, export, and flight owners are documented in [`SPREADSHEET_OPERATIONS.md`](SPREADSHEET_OPERATIONS.md).
- `commandReceipts`, `passengerImportOperations`, and `passengerExportOperations` persist replay
  identity and long-running import/export progress. `notificationEmailDeliveries` stores a
  privacy-safe, monotonic outcome ledger for CRM email sends; `notificationEmailEventSummaries`
  and `notificationEmailSummaryReadiness` provide bounded exact-or-explicitly-partial Activity
  counts.
- `authEmailDeliveries` stores a separate privacy-safe receipt for verification and password-reset
  sends. It contains a one-way correlation digest and safe provider outcome only—never recipient,
  token, URL, or message content. See [`AUTH_EMAIL_DELIVERY.md`](AUTH_EMAIL_DELIVERY.md).

## Auth and session flow

1. Browser calls `/api/auth/*`.
2. Next proxy forwards to Convex BetterAuth handler.
3. BetterAuth persists/session-validates inside Convex component storage.
4. Staff portal access is resolved through Convex staff rows and email-linked auth users.
5. Server-side Next code uses the Better Auth Convex Next helpers from `src/lib/auth-server.js`.
6. Client-side components use `authClient` (`useSession`, `signIn`, `signOut`, `requestPasswordReset`).

Cookie absence is the only anonymous server fast path: when a request contains no recognized
Better Auth cookie, Next skips the same-origin Convex token exchange and current-user query. Any
recognized cookie, including an expired one, still goes through the complete server validation
path. Auth and Portal routes may stream only their generic, identity-free loading shells while that
validation and Portal access resolution run; user, role, permission, and CRM data remain behind the
secure boundary.

Admin-provisioned staff sign in through Forgot password rather than sign-up. Google and email/password accounts autolink on the same email once the email/password account's email is verified; Google sign-in on an unverified email/password account is refused until that address is verified, so a pre-registered password can never ride a Google link. Password reset must enable email/password login on Google-only accounts, and a completed reset signs out every existing session for that account. A staff member's password is set only through a link emailed to them (the setup link or a reset link, recorded as `staffUsers.passwordSetByLinkAt`): when provisioning links an account that existed before the office added the person, or a pending staff member verifies their address, any other password on the account is removed and its sessions signed out (`convex/crm/staffPasswordSetup.ts`), so a stranger who signed up first with that address never gets a working staff password. Auth URL environment variables need full schemes, for example `http://localhost:3000`, and Next.js must be restarted after auth env changes because `src/lib/auth-server.js` reads those values at module load.

Verification and reset callbacks use bounded provider retry with stable idempotency and write a
dedicated privacy-safe receipt. Internal onboarding treats only a matching `sent` receipt as
delivery evidence; Better Auth's generic reset response is deliberately not interpreted as sent.

## Portal authorization

Portal role definitions live in `convex/crm/lib/rolePolicy.ts`; backend guards
consume them through `convex/crm/lib.ts`. The mirrored client constants live in
`src/lib/portal/constants.js`, while UI affordance helpers live in
`src/lib/portal/permissions.js`.

Important current rules:

- Admin has every permission.
- Directors receive every portal permission. Director Cement has all
  permissions except staff management, dropdown/settings management, and
  activity-log access.
- Any provisioned staff user with at least one role gets leave request, expense view, and expense creation baseline permissions.
- `listDirectory` requires Team Directory access. `listTeamOptions` is the narrower active-staff picker for assignment dropdowns and is guarded by `TEAM_PICKER_PERMISSIONS`.
- Cement base roles are scoped to Cement and Cement Bidding query types; Admin, Directors, and Director Cement are not restricted by cement query-type filtering.

See `docs/PORTAL_ROLES_AND_ACCESS.md` and `docs/PORTAL_PERMISSIONS_ARCHITECTURE.md`.

## What errors and logs may hold

Convex writes every thrown error, with its data, and everything printed into the function log. The
website's server does the same with its own. Neither may hold what a record or a form holds: no name,
phone, email, address, birth date, passport or GST number, health detail or free note.

- An error says which field is wrong, never what is in it. Labels, limits, record codes such as Job
  Card numbers, amounts and ids are fine. Whoever needs a value reads it from a query or from the
  answer of the call: answers are not logged.
- A caught error is logged by its kind (`failureName`), because its message can quote a whole form.
- `config/release/log-values.txt` lists every value that an error or a log is given. A new one fails
  `log-values.test.ts` until somebody has read it and added the line.

**Two people save the same record.** A form sends in `seen` what its fields held when it was opened.
Its command is a `seenMutation` and calls `assertStillAsSeen` after the access checks and before the
first write (`convex/crm/seenValues.ts`). When someone else saved another value meanwhile, the command
throws an error that names the fields. A page that sends `answersClash` gets an answer instead, with
what is saved now in words (`message`) and as values (`now`). Nothing was written in either case.

- Pages call such a command through `useClashMutation` or `useDueSoonMutation`. Both send
  `answersClash` and turn the answer back into a `ChangedMeanwhileError`, so a refusal never looks
  like a save. Any other client, such as an app, that sends `answersClash` has to look for
  `changedMeanwhile` in the answer.
- `seenValuesLog.convex.integration.ts` finds every command that takes `seen`, fills its texts, lets two
  people collide and searches the error and the console. A new form fails there until it has a case.

One thing is outside this: when a call does not fit a function's `args`, Convex refuses it before our
code runs, and its own error quotes the arguments. That happens to a page left open over a release
that changed those arguments, so a release adds arguments as optional and keeps old ones for a while.

## Portal CRM surfaces

The portal is routed by `src/components/portal/PortalWorkspace.tsx`, with shared data/state in
`src/components/portal/usePortalWorkspaceState.ts`.

Key backend modules:

- `convex/crm/dashboard.ts`: role-aware portal summary and drill-down counts.
- `convex/crm/activity.ts`, `notificationReads.ts`, `notificationSummary.ts`: in-app notification list, explicit read handling, and unread counts.
- `convex/crm/notificationEmails.ts`: Resend-backed email channel for workflow notifications.
- `convex/crm/queryTeamAssignment.ts`: sales/head/director query-team assignment workflow.
- `convex/crm/jobCards.ts`: job-card creation, downstream handoff, collaborator-aware access, travel series/travel batch operations.
- `convex/crm/imports.ts` and `importActions.ts`: spreadsheet preview/commit/export.
- `convex/crm/commandReceipts.ts`: actor-scoped command IDs and canonical payload digests for
  replay-safe writes.
- `convex/crm/commercialFiles.ts`: source/team-authorized file lifecycle plus the bounded,
  continuation-fenced 14-day retention purge described in
  [`COMMERCIAL_FILE_RETENTION.md`](COMMERCIAL_FILE_RETENTION.md).
- `convex/crm/notificationEmailLedger.ts`: monotonic delivery outcomes, transactional event
  projections, two-pass readiness reconciliation, and permissioned summaries.
- `convex/crm/savedViews.ts`: portal saved views, favorites, pinned sidebar links, and command-palette integration.

See `docs/PORTAL_CRM_WORKFLOWS.md` for the current operational workflow contract.

## Notification channels

Bell notifications and email notifications are separate channels:

- `publishWorkflowNotification` requires an explicit target plan for both channels.
- Bell rows target an exact `recipientRole`, `recipientStaffId`, or `authUserId`.
- Role email expansion uses portal roles plus additive additional alert roles and expands department
  notifications to the corresponding head role in `expandNotificationEmailRoles`; direct staff
  email targets resolve only the selected active staff records.
- `{ kind: "none" }` suppresses email for a workflow event without changing its bell rows.
- Notification read state should change only when the user clicks a notification, not merely when opening the bell dropdown or Activity panel.
- The always-mounted shell uses one `notificationBellState` subscription. Its eight visible rows
  resolve receipts through per-notification composite indexes; Activity's larger history remains
  route-gated.
- `notificationTargetCounts` stores total bell rows by exact role/staff/user target, while
  `notificationReadTargetCounts` stores per-staff or per-auth read totals for those targets. Current
  roles are summed at read time, direct+role rows have one composite target key, and staff-targeted
  rows remain stable across auth relink.
- Until `notificationUnreadProjectionReadiness` completes the notification, receipt, and two
  verification scans, the shell returns `coverage: partial` from a bounded legacy fallback. It
  returns `coverage: complete` only when the current projection version has zero marker residuals.

The `convex/crm/notificationUnreadProjectionMigration.ts` `startReconciliation` function is the
internal bounded backfill entrypoint. It processes 50 rows per scheduled mutation and converts legacy direct `readAt` state to
staff/user receipts before verification. An active or complete current generation is idempotent;
stale or failed generations can restart. Starting it and measuring the resulting shell query are
target-bound operations and require an explicitly identified non-production deployment first.

## Payment flow

1. `POST /api/create-order` validates auth + trip via Convex query, creates a Cashfree order, then writes pending booking in Convex (server-only, one booking per order, for exactly the order amount).
2. `POST /api/verify-payment` asks Cashfree for the order's payments and refunds and calls a Convex mutation to idempotently confirm the booking and decrement seats only when a successful payment, not refunded in full, matches what the booking owes. Nothing the browser says about the payment is trusted.
3. `POST /api/webhooks/cashfree` verifies the signature over the raw body, then replays payment and refund events into Convex. Its address must be [added in Cashfree's dashboard](BOOKING_PAYMENT_TRANSITIONS.md#before-new-orders-are-switched-on) before new orders are switched on. Booking orders have ids that start with `cit_bk_`; every other payment belongs to a payment link ([`PAYMENT_LINKS.md`](PAYMENT_LINKS.md)). A customer paying their own invoice opens such a link too ([`CUSTOMER_PAYMENTS.md`](CUSTOMER_PAYMENTS.md)).

New orders and new payment links each have a [Live Feature Control](OPERATIONAL_CONTROLS.md) that
is off until an Admin switches it on. Checking a payment and the webhook run whatever the controls
say. The Cashfree keys live on the Next.js server only (`CASHFREE_CLIENT_ID`,
`CASHFREE_CLIENT_SECRET`, `CASHFREE_ENVIRONMENT`). No page loads a Cashfree script, so the content
security policy lists no Cashfree host; adding a browser checkout means adding its hosts there.

`createPendingBooking` and the three public payment-status mutations (`confirmBookingByOrderId`,
`markPaymentFailedByOrderId`, `markRefundedByPaymentId`) call
`assertPaymentMutationSecret(args.serverSecret)` before changing booking state.
Next payment routes and the Cashfree webhook obtain that server capability from
`PAYMENT_MUTATION_SECRET` and fail closed when it is missing or invalid. See
[`BOOKING_PAYMENT_TRANSITIONS.md`](BOOKING_PAYMENT_TRANSITIONS.md) and
`convex/bookingsPaymentSecurity.test.ts`.

## Files and storage

Portal uploads use Convex generated upload URLs. Browser reads go through same-origin Next API routes under `/api/portal/files/...`. Those routes call Convex with the current user's auth context and respond with private no-store headers. Passport payloads are encrypted before durable storage.

Passport Name Scan reads names and the other passport fields from a Job Card's Google Drive folder through one Admin-connected CRM Google account (ADR 0021, ADR 0022): the OAuth callback is the Convex HTTP route `/google-drive/oauth/callback`, the refresh token is encrypted with `ENCRYPTION_KEY`, Drive's own OCR reads each file into a temporary Doc that is deleted afterwards, and only the names are stored in the clear: the other fields are encrypted with `ENCRYPTION_KEY` in the action that reads them. Setup is in [`GOOGLE_DRIVE_PASSPORT_NAME_SCAN.md`](GOOGLE_DRIVE_PASSPORT_NAME_SCAN.md).

## Build and verification

- `bunx convex codegen` regenerates `convex/_generated` and should run after Convex API/schema changes.
- `bunx convex codegen --typecheck enable` is part of the production build path and catches Convex TypeScript errors before Next.js builds.
- `bun run test -- <path...>` runs focused backend/frontend tests through the
  repository's isolated test configuration.
- `bun run lint` runs the raw Ultracite/Biome and anti-slop checks.
- `bun run lint:all` is the canonical lint gate: Ultracite must report zero errors and zero
  warnings, then anti-slop, the checked-in zero-diagnostic baseline, and Studio ESLint must pass.
- `bun run check` runs `lint:all`, the high-risk coverage contract, and Convex integration tests.
- `bun run performance:check` validates public asset budgets and the authenticated Staff Workspace
  performance baseline, including source-hash freshness.
- `bun run verify:local` runs the required target-neutral lint, typecheck, test, and coverage gate.
- Performance, assets, configuration, dependency audits, and Studio builds are separate checks run
  when the changed surface or release task requires them.
- `bun run build` runs Convex codegen with typecheck before `next build`.
- Portal UI changes should use browser verification when visual behavior matters.
- React Doctor is available through the repository-pinned `bun run doctor -- --verbose --scope changed --include-untracked --no-score` after portal frontend changes.

The five reviewed Convex API modules (`api.d.ts`, `api.js`, `dataModel.d.ts`, `server.d.ts`, and
`server.js`) are tracked under `convex/_generated` so credential-free tests work from a clean clone.
Every other file in that directory remains ignored and is rejected by diff hygiene. Target-bound
builds still run fresh Convex codegen before Next.js compiles.
See [`VERIFICATION.md`](VERIFICATION.md) for the distinction between focused,
target-neutral, deployment, and authenticated-production evidence.

## Migration tooling

Reviewed Convex migration and parity helpers live in `convex/migrations.ts` and focused migration
modules such as `convex/sacredBharatGroupMembershipMigration.ts`.
Sacred Bharat ranks use the mounted `@convex-dev/aggregate` component and hold only people who joined.
The first tracker's rows are cleared as `docs/migrations/sacred-bharat-leaderboard-ranks.md` says.
Active migration runbooks live under `docs/migrations/`, and Better Auth schema
generation is exposed as `bun run auth:schema:generate`. The earlier local
Postgres export/import scripts are no longer in this checkout; do not follow
stale references to a root migration-script directory.
