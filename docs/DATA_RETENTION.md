# Data retention schedule

The director approved this schedule on 7 November 2026. Each rule runs as its own scheduled job
behind its own Live Feature Control, so one can be switched on, paused or restored without the
others. **Every new job is off by default** (`standardEnabled: false`). Nothing is deleted or
anonymised until an Admin has reviewed that job's dry-run report and switched it on.

| Record | Kept for | Job and control | What the job does |
| --- | --- | --- | --- |
| Office access logs (`activityLogs`) | 1 year | `purge_activity_logs`, `jobs.purge_activity_logs` | Deletes the log rows |
| Website enquiries that never became a Query | 2 years | `purge_unconverted_enquiries`, `jobs.purge_unconverted_enquiries` | Deletes `pending` and `dismissed` inbound intents and their bell rows |
| Customer accounts | Until deleted, or 3 years idle | `purge_inactive_customer_accounts`, `jobs.purge_inactive_customer_accounts` | Deletes the sign-in, sessions, live verification tokens, profile (and its archived duplicates), identity links and journey entitlements; detaches bookings and strips their identity documents; keeps trip feedback comments without the person and deletes their photos |
| Bookings, invoices and payment links | 8 years | `retire_financial_records`, `jobs.retire_financial_records` | Anonymises website bookings; deletes CRM invoices with their payment links and what Cashfree notified about those; deletes the marks of Payment review and website payments that had no booking |
| Traveller records | 3 years after the trip | `anonymise_past_travellers`, `jobs.anonymise_past_travellers` | Anonymises the traveller; keeps the row |
| Passport scans | 90 days after the trip | `purge_passport_scans`, `jobs.purge_passport_scans` | Deletes the scan file and the encrypted passport details, and a trip's own passports with their Drive folder |
| Traveller feedback | 3 years | `purge_old_feedback`, `jobs.purge_old_feedback` | Deletes the response and its photos in storage |
| Field passport views (`fieldPassportAccessAudit`) | 1 year after the trip | `purge_field_passport_audit`, `jobs.purge_field_passport_audit` | Deletes the audit row (this job already existed and stays on) |
| Customer app sign-in requests (`customerAppSignInLinks`) | 1 day | `purge_customer_app_sign_in_links`, `jobs.purge_customer_app_sign_in_links` | Deletes the request (address, device and link digests) and the link's Better Auth verification row, which holds the address; on by default |
| Passport Name Scans (`passportNameScanRuns`, `passportNameScanResults`, `passportNameScanApplications`) | 90 days after the trip | `purge_passport_name_scans`, `jobs.purge_passport_name_scans` | Deletes the scan's result rows (ordinal, Drive file id, the name read, the other passport fields encrypted while the row waits for review, warnings), their application records, and then the run; runs by default once the catalog migration initialises it (ADR 0021, ADR 0022) |

Only the Operations Head and Admin read the field passport view log
(`crm/fieldPassports:listFieldPassportAccess`), shown on the Job Card as the **Passport views**
panel.

## Shared rules

- **Office dates.** Every period is counted in India Standard Time office dates, as office
  check-ins and field passports are. A record is past its period when its office date is before
  `today − period`; the last day of the period is still kept. 29 February minus a year is
  28 February. The code is `convex/crm/lib/retentionSchedule.ts`.
- **Trip end.** The end date, falling back to the start date. A traveller's trip ends on the later
  of the Job Card's own dates and their Travel Batch's, since a trip can be moved on the Job Card
  alone. A whole Job Card ends on the latest of its own dates and all its batches. **A trip whose Job Card has no
  date is never purged**, even when an old batch still has one: staff clear the dates of a postponed
  trip, and its records wait for the new date (owner decision, 31 December 2026). It shows in the
  reports as `kept_undated`.
- **Bounded runs.** Each run reads one page, applies it, and schedules the next page with the
  run's fixed time (`asOf`), following `crm/officeCheckInRetention`. No step scans unbounded.
  Each next page re-checks the job's control, so pausing a job stops a run in progress.
- **Files.** Storage files (passport scans, feedback photos and thumbnails) are deleted after
  their row, through `crm/storageReferences:deleteIfUnreferenced`, so a file another record
  still uses is never removed.
- **Same logic for the report and the job.** The dry run and the job plan the same page with the
  same code (`convex/crm/lib/retentionRun.ts`); the report only counts.

## What each job keeps

- **Travellers.** The row stays, so passenger, room and meal counts, tickets, visa outcomes and
  invoices still add up. The name becomes `Anonymised traveller`. Removed: contact number, email,
  gender, given name and surname, special requests, companions, hotel allocation, biometric
  appointment, the traveller's own guardian links, the minor flag with its "Parental consent
  received" mark, unresolved guardian names, import key, the fingerprints of imported values and import names (dealer, RSO, SO,
  description), the marketing consent note, and the copies of the passport expiry and check. Passport details and scans
  still left are deleted, and so are the encrypted details of them in Passport Name Scan rows; meal preference rows are deleted; rooming, seat and visa notes and the
  rooming "sharing with" text are cleared; the traveller's bell rows are deleted. The
  marks of who changed a value last (`lastChanges`, with the value before it: group, room, food, visa state and
  its dates and the like, never passport data or notes) are removed. Before that no screen, sheet or export shows them, and a mark older
  than seven days, when its press can no longer be taken back, goes with the next change of that traveller.
  `foodPreference` and `roomType` are required fields that feed the Job Card's meal and room
  counts, so they stay. Tickets keep their number as a financial reference. A minor on a later
  Travel Batch keeps its link to an anonymised guardian until the minor's own trip is past the
  period. Customer app records go with the trip records they cover (ADR 0020): the parental
  consents recorded for a minor, the app invites issued to a traveller and the traveller's checklist
  ticks are deleted when that traveller is anonymised, and so is their number for
  [phone messages](CUSTOMER_PHONE_MESSAGES.md) unless it was used again within the period. A traveller whom staff
  delete leaves no number, only the keyed hash of one that said STOP. A record that staff took the
  trip away from them loses the traveller and the reasons; the account stays shut out. A parent who deletes their account takes their consent records with it.
- **Passport scans.** The note that the visa desk checked it (`passportVisaDeskChecks`) goes with a passport. The whole
  `passportDetails` row goes: the encrypted payload, number hash,
  last four digits, expiry date, file name, the Drive file id of the scan the details were read
  from, and the staff check with who made it
  ([ADR 0022](adr/0022-passport-details-from-the-scan-and-a-staff-check.md)). The last four digits only help staff recognise the
  right passport while it is in use; once the scan is gone there is nothing to recognise. The
  traveller keeps the content-free status word (`passportStatus`, such as `Received`), and loses the
  copy of the check (`passportCheckStatus`), so it never shows Verified for a deleted passport. A
  rendered document preview of the scan is deleted with it, and so are the encrypted details that
  Passport Name Scan rows still hold of the same passport.
- **Bookings.** Amounts, status, currency, traveller count, the trip and the provider's order and
  payment ids stay as the payment record. Removed: traveller details, notes, the payment
  signature, the account link (replaced by `retention:anonymised`) and the booking's journey
  entitlements. A booking is past the period when both its booking date and its trip's end are.
- **Invoices.** They hold amounts and a number but no personal data. One is deleted when both its
  creation date and its Job Card's trip end are more than 8 years ago; an undated Job Card keeps
  its invoices, and so does an invoice whose Job Card is gone (its dates are unknown). A booking
  whose trip is gone is kept for the same reason. The CRM finance metrics are told about each
  deletion. An invoice also stays while one of its payment links changed within the 8 years.
- **Payment links** (`paymentLinks`). A row holds personal data: the customer's name, what the
  payment was for (typed by staff), the last four digits of the phone, an email hint such as
  `a•••@example.com`, and a keyed digest of the full phone and email. The full phone and email are
  never stored. It also holds the amounts, the link's address and the staff member who made it. A
  link is deleted with its invoice. If the invoice is already gone, the link goes once it has not
  changed for 8 years and its Job Card's trip ended more than 8 years ago. With no Job Card either,
  it goes only if no payment was ever recorded on it. An undated Job Card keeps it.
- **Payment link notifications** (`paymentLinkFacts`). Ids, amounts and states from Cashfree, with
  no personal data. They go with their link. One that belongs to no link here goes 8 years after it
  arrived.
- **Website payments without a booking** (`unbookedPayments`). Order and payment id, amount, currency and
  times from Cashfree, with no personal data. Each goes 8 years after it was recorded.
- **Marks of Payment review** (`paymentReviewChecks`). Who marked a payment as checked or took the mark
  away, when, and the reason they typed. Each goes 8 years after it was made, also when its payment
  is still open: that payment is then on the page as not checked. The notes of where something is wrong
  (`paymentReviewFinds`) and how far the job got (`paymentReviewProgress`) hold ids and times only. A
  note goes about a day after nothing is wrong there any more, also when its record was deleted.
- **Customer accounts.** Activity is the latest of the profile's `updatedAt` (rewritten at every
  sign-in by `authSync.syncFromIdentity`, and by a signed-in person's page load when it is over 24
  hours old or something in the profile changed; a load that changes nothing within the day writes
  nothing), the Better Auth user's dates, any session, and any
  booking or journey entitlement, across every identity id of the account (canonical and legacy
  ids from `authIdentityLinks`, and the old-site user id). Never touched: staff accounts (matched
  by id or email), accounts with any Sacred Bharat profile, visit or wishlist row, archived duplicate profiles, and accounts with 50 or more bookings
  or entitlements or 50 or more sessions (left for a person to review). Deletion runs the same
  `eraseCustomerAccount` as self-service deletion ([ADR 0019](adr/0019-self-service-customer-account-deletion.md)),
  except that journey entitlements are deleted rather than revoked. Bookings stay for the 8-year
  rule with their account link replaced by `retention:deleted-account`, the purchaser's note
  removed, and passport, document-expiry, national-ID and date-of-birth fields removed from the
  checkout traveller details.
- **Enquiries.** Converted intents are never touched. The `crmHandoffEvents` row holds no personal
  data and stays for the handoff counts.
- **Feedback.** Traveller feedback responses and their photo files and thumbnails, from a link or from
  the customer app. When the traveller who sent it from the app is anonymised first, the response loses
  their name, email and link, and keeps its comments and photos until its own date. When the account
  that sent it is deleted, by the customer or as inactive, the comments stay in the same way and the
  photos are deleted at once (owner answer, 22 Dec 2026). The feedback
  link (`travelerFeedbackRequests`) holds no personal data and stays. Tour managers' post-tour
  vendor feedback is not covered.
- **Field passport views.** Each row stores the trip's passport window close (`tripClosesAt`) and
  is kept until that close plus 365 days (`retainUntil`). The job re-reads the trip's dates first,
  so an extended trip keeps its rows longer. A trip that has lost its dates keeps its rows and is
  looked at again after 30 days. A row whose Job Card is gone keeps the close it recorded.

- **Passport Name Scans.** A scan keeps only what staff need to review it: the file's place in
  the folder (shown as "Passport 12 of 42"), the Drive file id and version, the surname and given
  names read, where they came from, the other passport fields as ciphertext with the names of the
  fields read, warning codes, the review state and revision, and who applied
  a row to which traveller (`passportNameScanApplications`, kept apart from the review state so a
  re-read keeps it). Drive file names, machine-readable text and the OCR text are
  never stored (ADR 0021, ADR 0022). The encrypted details stay only while the row waits for review:
  they go when it is applied or dismissed, when its file leaves the folder, and when the passport or
  the guest they belong to is deleted or anonymised, by staff or by the jobs above
  (`crm/passportScanRowDetails`). When only a passport goes, a row that was merely suggested for its
  guest keeps its details if it holds another number, because it is then another passport. After a guest
  is gone, scanning the same folder again reads their file's name but stores no details from it
  (`keepsNoDetails`) until Drive says that the file changed. Deleting a Job Card deletes its scans, rows
  and application records at once. Three limits: a row that nothing ties to the deleted guest keeps its
  details until the scan is deleted; a file that changes in Drive, by a rename too, brings its details
  back into the row; and a new scan after that, or of another folder, reads whatever is still in
  Drive. So delete the file there too. Names staff
  apply live on in the traveller row, and the details saved with them, with the Drive file id, in
  `passportDetails`, each under its own rule. Scanning the same folder again
  reuses the scan; it does not move the deletion, which follows the trip by the shared rules above
  (owner decision, 31 December 2026; before, a scan went 30 days after it last started). So a scan
  started more than 90 days after the trip is deleted by the next daily run, and an undated trip
  keeps its scans until it gets dates or the Job Card is deleted. A scan whose Job Card is gone is
  deleted, because nobody can review it. This job's standard state is on, like the sign-in request
  job, because the data exists only for one review. On a target whose control plane is already
  active it resolves Paused until `migrateOperationalControlCatalog` (or an Admin) initialises it,
  so that migration is a required release step (see the Google Drive runbook). Pausing it keeps
  scans until it is switched back on. A scan with more than 500 rows keeps its run row until a later daily run deletes the rest
  (`rows_deleted_run_kept`).
- **A trip's end brought forward lately** (31 December 2026). When staff make a Job Card's or Travel
  Batch's dates end earlier, or set them for the first time, the *Passport scans* job leaves the trip
  alone for 14 days (`tripEndMovedAt`, reported as `kept_dates_new`): 2026 typed for 2027 would otherwise
  delete every passport the next night. A trip whose dates stay, or move later, goes on day 90 as before.
  The other jobs here do not wait.
- **A passport that arrived lately** (31 December 2026). The *Passport scans* job deletes nothing that came
  less than 14 days ago, whatever the trip's dates say: a passport, its picture, a sheet's values or
  another file of it (`kept_passport_new`). The same 14 days follow after anybody changed that person or that
  passport, or checked it (`updatedAt`, `checkedAt`): a wrong group or a correction may need putting right too.
  No timer, count or automatic room moves those times, and a sheet that says nothing new does not either. The older ones of the same trip go on their day, and the
  trip's Drive folder stays while it holds one that is new (`kept_passport_new_trip_files`,
  `kept_passport_new_trip_folders`).
- **Somebody in no Travel Batch** (31 December 2026). For the *Passport scans* job their trip ends when the
  last batch of the Job Card does, since they may still travel with it; people in a batch keep that batch's
  end. The other jobs go by the Job Card's own dates.
- **Trip passports** ([ADR 0023](adr/0023-a-trips-passports-by-themselves.md)). They go with the
  *Passport scans* job and its switch, 90 days after the trip: the encrypted copy, the details read,
  the file rows and drops, the files in the Job Card's Drive folder and then the folder. The CRM's own
  rows and copies go in that run. What is in Drive goes on a queue that `maintain_google_drive` works
  off every 15 minutes, so that job has to be on as well. Deleting a passport, a traveller or a Job
  Card does the same at once, for a passport and a traveller with what is on that traveller. A passport of
  the trip that still waits for staff stays when a traveller is deleted, and goes with the trip. A file marked as not a passport keeps what was read, encrypted, for ten
  minutes with its picture, so that the press can be taken back; then both go in one step. Google does not let the CRM delete a file that belongs to another
  account. Such a file and its folder stay in Drive and are listed for an exact Admin in Settings,
  Integrations, with the account, to delete by hand. A folder that staff linked for a Passport Name
  Scan is never deleted, nor is anything in it.
- **Passport Name Scan temporary copies.** Each temporary Google Doc the scan creates for OCR is
  recorded (`passportNameScanTempDocs`: Drive file id, the account and connection generation that
  created it, the run, the time) before it is exported. When Google makes the Doc and its answer is
  lost, the 15-minute job finds the Doc by a mark only the CRM can see, and records it then. The record is deleted only once Google
  confirms the Doc is gone (or answers 404), or an exact Admin confirms in Settings that they
  deleted it in Drive; never by retention, so a copy is never forgotten. A copy left in an account
  that is no longer connected, or one Drive refused to delete on 20 automatic tries, stays recorded
  and is shown to Admins in Settings to delete by hand in Drive.

## Running the dry-run reports

Every rule has an internal dry-run query, `<module>:dryRun`, with
`{ asOf, cursor, secret }`. It returns content-free counts for one page:
`{ counts, continueCursor, isDone }`. `secret` is the deployment's `MIGRATION_SECRET`; a wrong
secret is refused before anything is read. Outcomes starting with `deleted` or `anonymised` are
what the job would change; `kept_*` and `already_*` are left alone. `payment_link_follows_invoice`
and `payment_link_fact_follows_link` are not decided on their own: they stay or go with that invoice
or link. A dry run counts such a row there even when its invoice is counted as `deleted_invoice`.

The summary action adds up the pages in one call:

```sh
bunx convex run crm/retention/reports:summarize \
  '{"job":"purge_passport_scans","secret":"<MIGRATION_SECRET>"}'
```

It returns `{ asOf, counts, pagesRead, isDone, continueCursor }`. It reads at most `maxPages`
pages (default 50, at most 200). If `isDone` is false, run it again with the returned
`continueCursor` and the same `asOf`, and add the counts.

| Job (`job` argument) | Dry-run query | Page size | Outcomes |
| --- | --- | --- | --- |
| `purge_activity_logs` | `crm/retention/activityLogs:dryRun` | 200 | `deleted` |
| `purge_unconverted_enquiries` | `crm/retention/enquiries:dryRun` | 100 | `deleted`, `kept_converted` |
| `purge_inactive_customer_accounts` | `crm/retention/customerAccounts:dryRun` | 20 | `deleted_account`, `kept_active`, `kept_staff`, `kept_sacred_bharat`, `kept_archived_duplicate`, `kept_too_many_links` |
| `retire_financial_records` | `crm/retention/financialRecords:dryRun` | 50 | `anonymised_booking`, `already_anonymised_booking`, `kept_booking_recent`, `kept_booking_undated`, `kept_booking_no_trip`, `deleted_invoice`, `kept_invoice_trip_recent`, `kept_invoice_undated`, `kept_invoice_no_job_card`, `kept_invoice_payment_link_recent`, `deleted_payment_link`, `payment_link_follows_invoice`, `kept_payment_link_recent`, `kept_payment_link_trip_recent`, `kept_payment_link_undated`, `kept_payment_link_no_job_card`, `deleted_payment_link_fact`, `payment_link_fact_follows_link`, `deleted_payment_review_check`, `deleted_unbooked_payment` |
| `anonymise_past_travellers` | `crm/retention/travellers:dryRun` | 25 | `anonymised`, `already_anonymised`, `kept_trip_recent`, `kept_undated`, `kept_no_job_card` |
| `purge_passport_scans` | `crm/retention/passportScans:dryRun` | 50 | `deleted`, `kept_trip_recent`, `kept_undated`, `kept_dates_new`, `kept_passport_new`, `kept_no_job_card`, `kept_no_traveller`; for a trip's own files and folder the same words with `_trip_files` or `_trip_folders` |
| `purge_old_feedback` | `crm/retention/feedback:dryRun` | 50 | `deleted_traveller_feedback` |
| `purge_field_passport_audit` | `crm/fieldPassportAuditRetention:dryRun` | 100 | `deleted`, `kept_trip_recent`, `kept_undated` |
| `purge_customer_app_sign_in_links` | `crm/customerAppSignInRetention:dryRun` | 200 | `deleted` |
| `purge_passport_name_scans` | `crm/passportNameScanRetention:dryRun` | 4 runs (up to 500 rows each) | `deleted`, `rows_deleted_run_kept`, `kept_trip_recent`, `kept_undated` |

Name the exact deployment before running anything against it. A dry run on Development or a
Preview is not evidence for Production; Production needs its own explicit approval and its own
report. Record the counts and the deployment identity, never record contents.

## Switching a job on

1. Run the job's dry-run summary on the exact target and review the counts with the owner.
2. In **Settings → Live feature controls**, find the job (for example *Passport scan retention*),
   stage it as **Available**, and apply with a reason that names the reviewed report. A temporary
   change set (30 minutes, 2 hours or 24 hours) lets the first run happen with automatic
   restoration to off afterwards.
3. The job runs at its next cron time. Daily: passport scans at 00:45 IST, activity logs at
   03:00 IST, enquiries at 03:15 IST. Weekly, early Monday IST: feedback 03:30, travellers 03:45,
   bookings and invoices 04:00, customer accounts 04:15.
4. Run the dry-run summary again; the `deleted` and `anonymised` counts should now be zero (or only
   records that became due since).
5. To stop a job, set it to **Paused**. A run that has already started stops before its next page;
   the page in progress (one transaction) completes.

The Production Test Lab lists a recipe for each job. While a job is off its recipe reports
*Skipped*; it never executes writes either way.

Deletions and anonymisation cannot be undone. Take a deployment backup before the first run of
each job on Production.
