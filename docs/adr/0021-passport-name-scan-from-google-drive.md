# ADR 0021: Passport Name Scan from a Google Drive folder

- Status: Proposed (owner request, Dec 2026); "Names only" superseded by
  [ADR 0022](0022-passport-details-from-the-scan-and-a-staff-check.md); beside it, a trip's passports
  go to the list by themselves since [ADR 0023](0023-a-trips-passports-by-themselves.md)
- Scope: the Staff Workspace Passport Documents view, Settings, Integrations, and the Convex
  modules `crm/googleDriveConnection*`, `crm/googleDriveOAuthHttp`, `crm/passportNameScan*` and
  `crm/lib/{driveFolderLink,googleDriveApi,googleDriveOAuthState,googleDriveTokenCrypto,passportNameExtraction,passportNameMatching}`

## Context

Operations type every traveller's name off their passport by hand. Clients already send passport
scans, and staff collect them in one Google Drive folder per Job Card. The owner asked for the CRM
to read those folders "just for names": connect a Google account kept for the CRM, point a scan at
a Job Card's folder, and let staff confirm the names before they reach the travellers.

The CRM keeps encrypted passport documents and their numbers, dates and nationality under strict
rules (`passportDetails`, ADR 0011's no-AI-provider spirit in ADR 0012). A name reader must not
become a second, weaker copy of that data.

## Decision

**One Google connection, owned by an Admin.** An exact Admin connects one dedicated CRM Google
account from Settings, Integrations. The OAuth authorization-code flow asks for offline access with
`prompt=consent` and the scopes `drive.readonly` and `drive.file`. The CSRF `state` is 32 random
bytes; only its SHA-256 digest is stored, bound to the Admin who started it, for ten minutes, and it
is deleted the first time it is used whatever the outcome. Google redirects to the Convex HTTP route
`GET /google-drive/oauth/callback`, which cannot see the browser session, so the binding means: the
state belongs to that Admin, the callback checks the Admin is still an active exact Admin, and the
connection is recorded as theirs. The refresh token is encrypted with `ENCRYPTION_KEY` (AES-256-GCM,
`convex/lib/encryption.ts`) in the `googleDriveConnections` singleton with the account email,
granted scopes, time and Admin. Tokens never leave the server; the callback redirects back to
Settings with a one-word outcome only. Disconnect revokes the grant at Google, on live alone ([ADR 0023](0023-a-trips-passports-by-themselves.md)); the connection row
is kept and only forgets the account (see "Simplified after the second review" below). Google
answering `invalid_grant` marks the connection `needs_reconnect`. Missing `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` or
`ENCRYPTION_KEY` shows "not set up", offers no Connect button, and never fails a page.

**Drive's own OCR, no new provider.** Each file is copied into the CRM account's Drive as a Google
Doc with the English OCR hint (`files.copy`, `ocrLanguage=en`), exported as `text/plain`, and the
temporary Doc is permanently deleted in a `finally` step. Each temporary Doc is recorded before it
is exported, and cleanup works only from those records (see "Simplified after the second review"
below). If Drive refuses the copy for scope reasons, the file is
downloaded with `drive.readonly` and re-uploaded as a converted Doc under `drive.file`, which the CRM
then owns and deletes. JPEG, PNG, GIF and PDF are read; anything else is `unsupported_type`. Drive's
"too large" answer becomes `too_large_for_drive_ocr` and tells staff to upload a smaller scan;
nothing is skipped silently. All Drive HTTP goes through one injectable `fetch` boundary
(`crm/lib/googleDriveApi.ts`), which tests replace with a fake Drive.

**Scope finding.** Google's `files.copy` reference lists `drive` and `drive.file` (not
`drive.readonly`) among its scopes, and `drive.file` covers only files the app created or was given.
Whether one token holding both `drive.readonly` and `drive.file` may copy a file the CRM did not
create is not stated. The pair is kept because it is the narrowest that can read shared folders and
write only the CRM's own temporary Docs; the download-and-convert fallback works with exactly these
two scopes. `drive.readonly` is a restricted scope: an Internal (Workspace) app, or a published
External app, avoids the seven-day refresh-token expiry that External apps in Testing get. Real
behaviour is confirmed only with a connected account.

**Names only.** *Superseded by
[ADR 0022](0022-passport-details-from-the-scan-and-a-staff-check.md): the scan now also reads the
other passport fields and keeps them encrypted. Machine-readable text, OCR text and file names are
still never stored.* A pure parser (`passportNameExtraction.ts`) reads the ICAO 9303 TD3
machine-readable zone and the printed "Surname" and "Given Name(s)" labels, tolerates common OCR
noise, uses check digits only to set a confidence flag, and prefers a printed name that extends a
cut machine-readable name. Rows store surname, given names, source, checksum flag, possible
truncation and warning codes. The passport number, dates, nationality, sex, machine-readable text
and OCR text are never stored, returned or logged; logs carry counts and failure codes only. Test
fixtures are synthetic.

**Authority.** Starting a scan and reading its results need the passport upload authority:
`manage:visa` from a role other than Tour Manager, an office grant on the Job Card, and never an
external tour manager (`canScanPassportNamesInStaffWorkspace`). Applying a name also needs
`manage:travellers`, and every row is re-checked: it must belong to this scan, and the traveller
must be on the scan's Job Card. Applying goes through the traveller edit path (search text, metric
sync, activity log). The scan never creates a traveller.

**Runs.** A run lists the folder itself (not subfolders), at most 300 files, and says when there are
more. Files are read in background batches of three with subscribable progress. A Job Card has one
active run; a run with no progress for five minutes counts as stalled (see "Attempts" below).
Scanning the same folder again reuses its run and rows, reconciles them against the current
listing, and leaves the retention date alone: it follows the trip.

**Matching.** A traveller is suggested only when exactly one on the Job Card scores at least 0.75.
Nothing is applied automatically: staff accept the suggestion, pick another traveller, edit the
name, or dismiss the row, then press "Apply selected names".

**Retention.** Runs, their rows and their application records are deleted 90 days after the trip
ends, by the same rule and period as passport scans (`RETENTION_PERIODS.passportScansAfterTrip`):
India office dates, a Job Card ends on the latest of its own dates and its Travel Batches, and a trip whose Job
Card has no date keeps its scans. A run whose Job Card is gone is deleted. *Changed 31 December 2026 (owner decision: "the
automatic deletion should happen after the trip is done + 90 days"); before, a run was deleted 30
days after it last started.* The deletion is done by the daily
`purge_passport_name_scans` job under Live Feature Controls. Its standard state is on. On a target
whose control plane is already active, a new control has no stored state and resolves Paused, so
the release runs `migrateOperationalControlCatalog`, the path earlier jobs used, which initialises
it to Normal Behavior. The migration is a required release step, not an option.

## Hardening after review (Dec 2026)

An independent review of the first implementation found thirteen gaps. The decisions below close
them.

**Folder binding.** A Drive folder is bound to one Job Card in `passportNameScanFolderBindings`
(unique by folder, one per Job Card). The first successful listing binds the folder. A folder bound
to another Job Card is refused with "already linked to another Job Card", naming nothing about that
trip. Moving a Job Card to a different folder needs an Admin or Operations Head with the office
grant; the move deletes the old binding. The listing and every batch re-check the binding before
reading, and apply refuses once the binding is lost. **Residual:** a folder no Job Card has claimed
can still be bound by anyone with scan authority on this Job Card, even if it holds another trip's
passports. Sharing discipline (one folder per Job Card, shared only with the CRM account) remains
the control for that.

**File labels.** *Superseded by "Simplified after the second review".* The raw Drive file name is never stored. The row keeps a display label with every
run of four or more digits, date-like text and machine-readable runs of `<` replaced by `•`, cut to
80 characters. The parser refuses any name part that still holds digits or characters other than
letters, spaces, hyphens and apostrophes after normalisation (`no_name_found`).

**Connection lifecycle.** *Superseded by "Simplified after the second review".* The connection carries a `revision` that every save, delete,
`needs_reconnect` mark and disconnect checks and bumps (compare-and-set). Disconnect sets
`revoke_pending`, which blocks scans and keeps the encrypted token; the row is deleted only once
Google confirms the revoke. An Admin can retry from Settings, and `maintain_google_drive` retries
with backoff from 15 minutes to a day, at most 20 times. The OAuth state records the connection id
and revision it expects. The save re-checks that the starting Admin is still an active exact Admin
and that the connection has not changed; otherwise the new grant is revoked (or queued in
`googleDriveRevocations` if Google does not confirm) and nothing is stored. Replacing the account
queues the old grant for revoking the same way. Reconnecting the same account does not revoke the
old token: Google revokes a whole grant per user and client, so that would revoke the new one too.

**Applying.** Only a row read successfully and still pending review applies; an applied row
replays only for the same traveller and names. Two rows naming the same traveller in one request
are refused, and naming a traveller another applied row already named needs an explicit
`reconfirm` that the portal sends only after staff confirm. A read missing a surname or given
names, possibly cut short, or without proven check digits is never preselected. Apply refuses to
clear a stored surname or given name unless the row carries `confirmClear`, again set only after a
confirmation. The portal sends at most 25 rows per request (the server accepts 100) and keeps each
row's outcome when one request fails.

**Attempts.** Each start or restart bumps the run's `attempt`. Every scheduled step and write
carries it, and a step from an older attempt does nothing. Queries expose `stalled` when an active
run's heartbeat is more than five minutes old, and the portal offers "Restart scan". A batch marks
each file with its attempt as it begins reading it and clears the mark with the outcome. A file
still marked when the next batch claims it never finished (its read hung or killed the worker), so
it fails as `read_interrupted` and is not read again until it changes in Drive: one bad file cannot
stop every restart. A file whose read throws is recorded as `ocr_failed` and the batch goes on.

**Reconciling reruns.** Rows store the Drive file's version (or modified time). A changed file is
read again and its review reset, including a row already applied; a file gone from the folder is
marked removed and hidden from review and apply. A run never stores more than 300 rows: removed
rows nobody applied are reclaimed first, and files that still do not fit are counted in
`omittedFiles` and reported, never dropped silently.

**Budgets.** Files the listing says are over 10 MB are refused as `too_large_for_drive_ocr` before
any download or copy, and streamed reads stop at the same cap. Every Google request has a 20-second
`AbortController` timeout (reported as `google_unavailable`). Listings read at most five pages. A
batch starts no new file after four minutes, leaving time to delete the temporary Doc, and none
after Drive answers `drive_rate_limited` (the next batch waits 30 seconds). Exported OCR text over
256 KB is refused as `ocr_failed`, and the MRZ pattern is bounded to TD3 lengths and only tried on
lines short enough to be MRZ, so hostile text cannot make name extraction slow.

**Maintenance job.** `maintain_google_drive` (`jobs.maintain_google_drive`, every 15 minutes,
standard state on, initialised by the same catalog migration) retries pending revokes and deletes
recorded temporary Docs older than 30 minutes. The portal shows "Temporary copy cleanup pending"
separately from the names read. (The Drive listing sweep by app property was dropped; see below.)

## Simplified after the second review (Dec 2026)

A second review found that each guard added to the OAuth, revoke and cleanup paths opened a new
race. These paths were simplified by removing the race-prone parts rather than guarding them. The
contract is frozen as a numbered list, each item naming the test that enforces it, in
[`docs/passport-name-scan-invariants.md`](../passport-name-scan-invariants.md).

**One connection row, serialized changes.** `googleDriveConnections` holds one row that is never
deleted. Its `generation` only grows: it bumps on every save, disconnect and `needs_reconnect`
mark. Its status is `disconnected`, `connected` or `needs_reconnect`; "revoke pending" is not a
stored status but is derived from a non-empty `googleDriveRevocations` queue, so it cannot drift
from the queue. Starting a sign-in records the generation it saw and is refused while connected,
while any revoke is queued ("Still finishing the disconnect from Google; retry, or revoke the CRM's
access at myaccount.google.com/permissions"), and while another sign-in is in flight (one at a
time, for ten minutes). The save step stores the grant only if the Admin is still an active exact
Admin, the generation is unchanged and nothing is queued; every other outcome after Google
exchanged the code (missing scope, account lookup failure, stale generation, demoted Admin) puts
the new grant on the same durable revoke queue in the same transaction. This removes the
same-account reconnect versus retry-revoke interleaving and the connect, disconnect, late-save
case. "Connect a different account" was deleted: changing accounts is disconnect, then connect.
Revoke retries select due, non-exhausted rows before taking their bounded batch; a grant whose 20
automatic attempts ran out is shown to Admins as "revoke by hand at Google".

**Temporary Docs are recorded, not searched for.** Before exporting a temporary Doc, the scan
records its Drive file id with the connection generation, account and run in
`passportNameScanTempDocs`. If recording fails, the Doc is deleted at once. Cleanup works only from
those records and deletes with the account that created the Doc; the record is cleared only when
Google confirms the delete or answers 404. A record whose account is no longer connected is kept
and shown to Admins: "N temporary copies left in <account> — delete them in Drive". The app-property
listing sweep and the per-row `tempDocNotDeleted` flag were removed; a run's `cleanupPending` is
the count of its records. A delete Drive refuses backs off like the revoke queue (`attempts`,
`nextAttemptAt`, `exhausted`): cleanup selects due, non-exhausted records through the index before
taking its batch, so refused Docs never crowd out the rest, and after 20 tries a record is shown to
Admins to delete by hand. Once an Admin has deleted Docs in Drive, they say so in Settings
(confirm-gated) and the records are cleared: every record of an account the CRM is not connected
as, or only the given-up ones of the connected account. Settings reads these per account through
the index, bounded in accounts and records.

**Generated labels instead of redacted file names.** File names never leave the Drive action.
Recording a listing takes only Drive ids, versions, sizes and each file's ordinal in Drive-name
order, and the portal shows "Passport 12 of 42" with a link built from the Drive file id for staff
the folder is shared with. Staff-edited names go through the same server-side validator as OCR
names (NFC-normalized; letters and combining marks in any script, spaces, hyphens, apostrophes,
length cap) before any write to a result, a traveller or an activity message.

**Binding re-checks authority.** The listing step re-checks the starter's current authority (scan
authority, office grant and, for a move, the rebind role) and that the Job Card still exists before
binding; otherwise the run fails with `access_changed`. Deleting a Job Card releases its folder
binding in the same transaction.

**Listings fail closed.** Each listing page is byte-capped and decoded strictly; a malformed,
oversized or truncated page fails the run (`listing_incomplete`) and a Google error fails it
(`google_unavailable`) rather than producing an empty result. Rows are marked removed only after a
complete listing (no cap hit, no page error).

**Apply binds to the reviewed revision.** Each result row has a `reviewRevision` that bumps
whenever the row is read again. Apply sends the revision staff reviewed, and a mismatch is refused
with "This passport was re-read; review again." The portal keeps confirmations only for the exact
values and revision they were given for. Who applied a row to which traveller is kept in
`passportNameScanApplications`, apart from the review state, so the reconfirmation check survives a
re-read.

**Stalls.** Queries expose the run's `heartbeatAt`; the portal re-checks with a timer at the
five-minute threshold, and the server re-checks before any restart. A batch checks its attempt
before each Drive call, not only before writes.

## Consequences

- Staff stop retyping names; a person still confirms each one.
- The CRM Google account sees whatever is shared with it, so Operations share each Job Card's
  folder with that account and nothing else. Admins should use a dedicated account, not a person's.
- Drive OCR quality decides what is read. Small or blurred scans fail with a named reason.
- A second Drive integration would reuse the connection and the fetch boundary, not add another.
