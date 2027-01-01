# Production Test Lab and Live Feature Controls

Staff Workspace Settings gives the exact `Admin` role two separate operational tools. Directors
and every other role are denied both the browser queries and the Convex mutations.

- **Production Test Lab** checks major feature boundaries through recording substitutes. It does
  not send communications, create CRM or payment records, call providers, write files, publish
  content, or execute scheduled jobs.
- **Live Feature Controls** changes normal traffic. An Admin stages changes, reviews the complete
  set and target, supplies a reason, and applies the set immediately in one Convex transaction.

Every screen shows the environment, deployment identity, and source revision. A local result, a
Preview result, and a Production result are separate evidence.

## Live Feature Controls

The catalog contains 44 independently recoverable controls:

- public Sacred Bharat / 001 availability;
- inbound CRM intake, Sales bell, Sales email, and `info@citius.in` mailbox email;
- master CRM bell and workflow-email channels;
- Auth verification, password-reset, staff-setup, and account-deleted emails;
- Citius Concierge and Journey Planner provider requests;
- new Cashfree orders (not verification, webhooks, or in-flight completion), off by default;
- new Cashfree payment links for invoices (links already sent stay payable and their payments are
  still recorded), off by default;
- customers seeing and paying their own invoices (payments already started stay payable and are
  still recorded), off by default; see [Customer payments](CUSTOMER_PAYMENTS.md);
- customer booking emails (confirmation, tax-invoice-ready and refund); pausing them never
  affects payment completion or invoice issue — see
  [Booking emails and invoices](BOOKING_EMAILS_AND_INVOICES.md);
- customer app invite emails sent from the Job Card; invite links staff copy by hand still work
  while they are paused;
- document-preview preparation;
- trip passports: a Drive folder per Job Card, passports taken in and read by themselves
  ([ADR 0023](adr/0023-a-trips-passports-by-themselves.md)), off by default; and
- twenty-five individual scheduled jobs. The seven data retention jobs are off by default; see
  [the data retention schedule](DATA_RETENTION.md).

A control added to the catalog after the control plane was activated has no stored state on that
target, so it resolves Paused until an Admin sets it or `migrateOperationalControlCatalog`
initialises it to Normal Behavior. For many switches that means on, where the missing row meant paused. So
that step adds only the switches named in `addKeys`, needs those in `keepDisabled` to be switched off, and
changes nothing when it finds anything else. `inspectOperationalControlCatalog` lists what is missing and what
each would become, without a change. Two controls are exempt and resolve Available whenever their
state is missing, expired or corrupt: CRM intake, and the Pending booking invoices job, which only
issues invoices the Billing policy already promises and does nothing until the company's invoice
details are configured.

The switch always shows what an Admin set. A feature can be switched on while another feature it
needs is paused. It then stays off: its label says **Off: needs another feature**, and a line below
names the feature it waits for. **Use the default, which is on** (or **off**) removes the Admin's own
setting and returns to the catalog behavior. A control whose default is off shows its switch as off,
marked **Off by default**.

When the stored state is missing, stored twice or expired, the switch shows what the feature really
does. The label says **Off** or **On** and who has to act: **needs a developer** when the server
refuses a change, **set it again** when an Admin can. The line of a closed group counts both.

The catalog is grouped by product area. It has a search and the filters **Paused**, **Blocked**,
**Temporary** and **Changes not applied yet**. Where a control is enforced, its revision and who last
changed it are under **Technical details**.

### The switches of the old payment provider

Two switches belonged to the provider used before Cashfree (`RETIRED_PAYMENT_CONTROL_KEYS` in
`convex/crm/lib/operationalControls.ts`). They are no longer controls: they do not appear in the catalog, the gateway always
answers them with off, and their stored state is never handed to a Cashfree control, not even by
the catalog migration. Their stored rows are left as they are, and past change sets, audit events
and Test Lab runs that name them stay readable but cannot be undone or run again.

### Switching Cashfree on

All three Cashfree controls resolve to off before activation, without a stored state, at normal
behavior, and when their state is expired or corrupt. Only an Admin's own Apply turns one on. On a
target whose control plane was activated before these controls existed, run
`migrateOperationalControlCatalog` first: Apply refuses a control that has no stored state yet.
A local Next.js server without the gateway settings also keeps them off.

Before turning on **new Cashfree orders**, add the webhook endpoint
`https://<final site host>/api/webhooks/cashfree` in Cashfree's dashboard, with API version
`2026-01-01` and the success payment, failed payment, user dropped payment, refund, auto refund and
payment link events. The host must answer without a redirect. The control does not check this. The
steps are in [Before new orders are switched on](BOOKING_PAYMENT_TRANSITIONS.md#before-new-orders-are-switched-on).

### Review and apply

An Admin may stage any number of changes. Review and Apply displays every before/after state, the
exact target, the restoration choice, and one required multiline reason. The reason has no product
character limit or client-side truncation. Apply uses optimistic revisions: if any row is stale or
invalid, the entire transaction fails and no control changes.

A successful mutation records a Production Change Set and audit identity. The Settings surface
keeps the newest durable receipt visible with the actor, time, target, revision, reason,
before/after states, and restoration time.

### Automatic Restoration

A temporary Production Change Set schedules an internal Convex mutation for 30 minutes, 2 hours,
or 24 hours later. These are server-authoritative durations: Convex validates the selected duration
and calculates the restoration deadline from its own clock, so a browser cannot choose an arbitrary
deadline. The change set stores the complete state immediately preceding Apply. At the scheduled
time, every changed control is restored atomically to that exact snapshot.

Restoration succeeds only while every changed control still belongs to the change set at the
expected revision. A conflict changes nothing and records a dedicated failed-restoration audit.
Successful restoration records its own audit and is idempotent.

### Undo

Undo is offered only for the newest change set whose complete applied state is still current—even
when an older current change set controls a disjoint capability. It restores the complete preceding
state, cancels scheduled restoration, writes one audit, and marks the change set Undone. A repeated
click, historical change, rollback of an Undo, or superseded state is rejected. Historical entries
remain view-only.

Activity events, effect receipts, and Test Lab runs are immutable and paginated. Change-set cards
show the current resolution state and link to those separate activity event IDs.

## Production Test Lab

The Test Lab intentionally covers major operational boundaries rather than routine CRM CRUD that
already has automated test coverage. The initial recipes are:

- Inbound Leads;
- Auth email;
- CRM notifications;
- Citius Concierge;
- Journey Planner;
- new Cashfree order creation;
- document-preview preparation;
- Sacred Bharat publication; and
- all twenty-five scheduled-job registrations.

Effect v4 owns recipe sequencing, typed probe failures, controlled service layers, independent
continuation, timeout/interruption, and cleanup. Each recipe checks the corresponding live gates,
validates its immutable input and domain preparation, reaches controlled recording boundaries,
records redacted descriptions of effects that would have occurred, and then runs cleanup. Results
include Passed, Failed, or Skipped steps, duration, cleanup status, target identity, source revision,
and an optional Admin note. A failed recipe does not prevent independent selected recipes from
producing evidence.

A run is persisted as Running before its Effect program starts. A second run that overlaps any
active recipe for the same Admin is rejected. Recipe choices and the note are immutable after start;
Staff Workspace locks those controls and offers Resume when a reload discovers active work. Reusing
the original command resumes the same run rather than creating duplicate evidence. If an overlapping
run remains Running for more than 15 minutes, the next start closes the interrupted run as Failed with
durable evidence before creating its replacement.

Production Test Lab evidence is stored only in `productionTestRuns`; it does not create synthetic
leads or ordinary business rows. A paused or blocked live control yields Skipped evidence instead
of temporarily overriding normal traffic.

## Runtime behavior and safety kernel

All runtime enforcement resolves on the server at the final effect boundary. A dependent effect
cannot bypass its master control. New Cashfree orders and payment links can be paused, while verification,
webhooks, and already-started payment completion remain available. The exact-Admin authorization,
control reads and writes, audit/evidence storage, Automatic Restoration, and in-flight payment
completion are part of the Operational Safety Kernel and are not exposed as controls.

The activation marker remains only for release setup. Activation, status inspection, and catalog
migration are internal Convex functions and are not callable by Staff Workspace. Both activation
and `migrateOperationalControlCatalog` require the operator to pass the expected environment,
deployment identity, and source revision; a mismatch rejects the complete operation. During a
mixed-version rollout, the server temporarily accepts the three retired coarse keys and an old
gateway payload with `synthetic: false`. Fine-grained state takes precedence; otherwise the coarse
row supplies the compatible state. Catalog migration copies that row's state, expiry, reason,
revision, and actor provenance to its fine-grained replacements before deleting it. Legacy clients
may also submit an absolute restoration time only when it maps within five minutes of one of the
three supported durations. Synthetic overrides, test tokens/scopes, the retired per-row setter,
historical rollback, and synthetic override/session tables remain unavailable.

## Target configuration and release boundary

Non-development targets must provide:

- `OPERATIONAL_CONTROL_TARGET_ID`, a human-recognizable deployment identity; and
- `OPERATIONAL_CONTROL_SOURCE_REVISION`, the exact source revision.

`VERCEL_ENV` identifies Development, Preview, or Production. Missing or unsupported identity fails
closed on every target. The gateway secret used by runtime enforcement remains server-only. Main
Production builds validate Vercel's exact 40-character Git revision, deploy Convex, and then update
`OPERATIONAL_CONTROL_SOURCE_REVISION` plus `VERCEL_ENV=production` together on that selected Convex
deployment. `OPERATIONAL_CONTROL_TARGET_ID` remains one-time target configuration. Preview identity
remains separately configured and is not changed by the main Production release path.

Source implementation, local tests, and target-neutral builds do not authorize deployment,
catalog migration, activation, Preview mutation, Production mutation, or domain promotion. Each
hosted action requires fresh authority for the exact target, and its evidence must be recorded
separately.
