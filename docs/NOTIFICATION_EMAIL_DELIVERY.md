# Notification email delivery

CRM notification email is queued from the same transaction that creates its in-app notification
rows. `publishWorkflowNotification` requires separate, explicit bell and email targets. The first
inserted notification ID is the stable event identity passed to the scheduled action. Bell rows
target exact roles, users, or staff IDs; role email targets use portal roles plus additive
**Additional email alert roles**, while direct staff targets resolve only the selected staff IDs.

![Notification delivery and replay flow](../diagrams/notification-delivery-replay.svg)

The editable source is `diagrams/notification-delivery-replay.mmd`; the rendered SVG/PNG and
Excalidraw scene are kept beside it.

## Idempotency

Each provider request uses an idempotency key shaped as:

```text
crm-notification/<notification-id>/<recipient-sha256-prefix>
```

The recipient is normalized and hashed before it enters the key. Titles, bodies, record details, email addresses, and secrets are not included. Every retry for a recipient—including 429, provider 5xx, ambiguous network failure, or scheduled-action replay—reuses the same key. Different recipients for the same event receive distinct keys. Sequential recipient staggering and retry backoff remain in place.

Resend currently retains idempotency keys for a provider-defined window. Scheduler replays must therefore preserve the original event ID and must never replace it with a retry timestamp.

## Delivery ledger

Each recipient outcome is recorded in `notificationEmailDeliveries` with one of these monotonic
statuses: `queued`, `sending`, `retrying`, `sent`, `skipped`, or `exhausted`. A later scheduler replay
cannot move a `sent` row back to `queued` or `sending`, and ledger writes retry with bounded
backoff if the recording mutation is temporarily unavailable. Reusing one idempotency key with a
different event ID fails closed rather than moving or double-counting the recipient.

Every accepted insert or status transition updates `notificationEmailEventSummaries` in the same
transaction and records the projected event/status marker on the delivery row. The Activity query
reads this bounded projection instead of truncating recipient rows. It returns `coverage: complete`
only after `notificationEmailSummaryReadiness` records a successful backfill and independent
verification pass for the current projection version. Before that point—including an interrupted or
failed reconciliation—it returns `coverage: partial`, and Activity labels the counts as partial.

`startDeliverySummaryReconciliation` schedules 50-row pages. The backfill adds only unprojected or
stale transitions, so restart and replay are idempotent. A second full scan must find zero residual
markers before readiness becomes complete. Active/current runs do not schedule a competing
generation; a stale or failed generation may be restarted. This entrypoint is target-bound: invoke
and verify it separately on each approved non-production deployment before any production rollout.

The Activity delivery summary is guarded by `view:emailDeliveryStatus` and returns grouped counts
only when the caller can receive the originating bell notification. It never returns raw recipient
addresses, recipient hashes, message content, provider status, or provider response bodies.
Department heads, Admin, Directors, and Director Cement receive this oversight permission; ordinary
department roles do not.

### One summary per event, and the day limit

The recipients of one event are queued one after another, because they share its summary row. Side by
side, each finds no row and adds its own; from 22 October to December 2026 that made every email to
two or more people get stuck. Every write to a summary first joins rows that share its event, so a
doubled one mends itself when one of its emails moves.

An email that was never tried leaves within 24 hours (`NOTIFICATION_MAX_WAIT_MS`) or not at all.
Claiming it is the only way to send, and that checks the limit first: a late email becomes `skipped`
with `waited_too_long`, and its address is removed. Emails that were tried keep the rule of the
idempotency window.

`crm/notificationEmailRepair:countStuckEmails` counts what is stuck and only reads.
`repairStuckEmails` drops late emails and joins doubled summaries; it sends nothing. RELEASE.md has
the steps.

### One retry by a person

**Recovery** opens on the first kind of work that has something stuck, and its picker has the number of
each kind (`crm/recovery:counts`, from the newest 200 of each). People who may see email delivery find what failed there under **Email**, only for updates they may read
(`convex/crm/emailRetry.ts`): the reason in plain words, never an address or a text of the provider.

An email to one named person also shows to Admin and Directors, with that person's name
(`readsOnePersonsEmail`; Director Cement is not meant). An email to a role, to whoever has a kind of
work, or to two or more people shows only to those it was for. This is Recovery's reading alone: who
receives an update, the bell, Activity and who may send it again stay with `canReceiveNotification`.
So an Admin reads that only the person can send it again, or that nobody can when that person may not
see email delivery (such as Sales).

The people an update was for can send a failed email once more. It goes to those it did not reach, who
are still active and may still see the record; the claim checks that again. `retriedAt` is set in the same transaction, so a second
press, also from another window, queues nobody, and the retry is never offered twice. Nothing is sent
again by itself.

- An email that may have arrived goes again only within a day of its first attempt and to the same
  address: the provider then drops a second copy, because the idempotency key is the same.
- An email goes again only to the address it failed for. When that person's address has changed since,
  staff read so and nothing is offered: the new mailbox may already have the update.
- An email whose result the sender before this outbox never recorded
  (`legacy_attempt_outcome_unknown`) may have arrived and is never sent again.
- After seven days it is old news and is not offered.
- `email.crm_retry` is off until an Admin switches it on. Turning it off also stops a retry that waits.

### A website enquiry never waits for its emails

`submitIntentInternal` saves the enquiry, then runs its bell and emails in a transaction of their own
inside the same mutation. When they fail, only they are undone: the enquiry stays, its effects read
`failed`, the Convex log has `inbound_enquiry_notification_failed` with the enquiry's id, and they are
tried once more a minute later. When the site refuses an enquiry with a 503, its log has
`inbound_enquiry_refused` with a reason and the Convex request id. Neither line holds personal data.

## Customer booking email

The same outbox, ledger, idempotency keys and pacing deliver customer booking confirmation,
tax-invoice-ready and refund emails. Those jobs carry the `customer_booking` recipient purpose and
the `email.customer_booking` control. They never resolve their recipient to a staff member, are
eligible only while their booking exists, and render their message from the booking rather than
the staff notification template. Their event identities are `<kind>/<bookingId>`. See
[Booking emails and invoices](BOOKING_EMAILS_AND_INVOICES.md).

## Customer app invite email

`customerTripInviteEmails:send` emails travellers their invite to the customer app
([ADR 0020](adr/0020-customer-app-trip-invites.md)) through the same outbox, with the
`customer_trip_invite` recipient purpose, the `email.customer_trip_invite` control and the event
identity `customer_trip_invite/<inviteId>`. It leaves through `sendCustomerMessage`
(`convex/lib/customerMessages.ts`), which takes `{ channel, to, template, variables }`. WhatsApp and
RCS have [their own outbox](CUSTOMER_PHONE_MESSAGES.md); while it is off they answer `not_set_up` and
queue nothing.

- **The link is never stored.** Its secret is an HMAC of the invite id under `BETTER_AUTH_SECRET`,
  worked out again for each attempt. The frozen message holds the words `ADDED-WHEN-SENT` in its
  place until the provider call, so nothing has to be cleaned up afterwards. Changing the auth
  secret while emails wait drops them; links already sent keep working.
- Every attempt checks again that the invite is unused and not replaced, and that the traveller is
  travelling, an adult and still at that address. Otherwise the job is skipped with
  `invite_no_longer_valid`.
- Operations see sending, sent or failed, with a reason, per traveller. A failed one is sent again
  as a new invite, which ends the earlier link.
- An attempt without a clear answer (a timeout, a provider 5xx, an unreadable receipt, or a worker that
  never reported back) sets `mayHaveArrived` on the job and its ledger row. It stays set, so a job
  that later ends as skipped or refused still reads "may have arrived".
- Changing or removing the traveller's email ends their unused invite (`endInviteOnEmailChange`).

## Environment transition

`RESEND_API_KEY` is canonical in both Next.js and Convex environments.

`RESEND_KEY` is a temporary legacy fallback for Convex notifications and the legacy Next.js contact
email endpoint through **30 September 2026**. The consented Website enquiry form queues its Sales
and `info@citius.in` delivery through Convex notification delivery. When the fallback is used, the
action logs only the legacy variable name and migration deadline; it never logs the value. Remove
the fallback after every environment has been checked and migrated.

Operator checklist:

1. Set `RESEND_API_KEY` in the Convex deployment environment.
2. Trigger one non-production CRM notification and confirm delivery.
3. Remove `RESEND_KEY` from that environment.
4. Repeat for preview and production before the sunset date.
5. Remove the fallback constants and tests after the migration is complete.

## How emails look

Every email the site sends itself uses one frame, `convex/lib/transactionalEmail.tsx`: the Services
page's blue cover, the message, the details and one button. Planes and a passport join the cover on
trip invites and booking emails, whose `context` starts with "Citius Holidays". Staff and sign-in
emails have the plain blue top. Payment link emails are Cashfree's, in Cashfree's own design.

- **Pictures** are in `public/images/email` and load from `www.citiusholidays.com`. Emails already in
  inboxes keep loading them, so never remove or change one. Give a changed picture a new name, and
  have it live on the website before the frame that asks for it. `next.config.mjs` names each one.
- **Wording** is recorded in `src/emails/emailWording.test.ts` for every title, and for each sentence
  a title can carry. Cashfree's payment link emails are not in it. A change of look must leave the
  record alone. After a wanted change of wording, read the difference and update the snapshot.
- **Frame** checks (size, button, contrast in light and dark, pictures) are in
  `src/emails/emailFrame.test.ts`. A new kind of email belongs in `test-helpers/emailCases.ts`, which
  feeds both.
- **Samples** for a real inbox: `bun run email-samples --to you@example.com` shows four, and sends
  them only with `--send` and `RESEND_API_KEY`.
