# ADR 0021: Passport Name Scan from a Google Drive folder

- Status: Proposed (owner request, Dec 2026)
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
Settings with a one-word outcome only. Disconnect revokes the grant at Google and deletes the row
only once Google confirms (see "Connection lifecycle" below). Google answering `invalid_grant` marks
the connection `needs_reconnect`. Missing `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` or
`ENCRYPTION_KEY` shows "not set up", offers no Connect button, and never fails a page.

**Drive's own OCR, no new provider.** Each file is copied into the CRM account's Drive as a Google
Doc with the English OCR hint (`files.copy`, `ocrLanguage=en`), exported as `text/plain`, and the
temporary Doc is permanently deleted in a `finally` step (three attempts; a failure is recorded as
`tempDocNotDeleted` and counted on the run as `cleanupPending`). Every temporary Doc carries the app
properties `citiusPassportOcr=1`, its creation time and its result row, set when it is created on
both the copy and the import path, so a later job can find it. If Drive refuses the copy for scope reasons, the file is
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

**Names only.** A pure parser (`passportNameExtraction.ts`) reads the ICAO 9303 TD3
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
listing, and restarts the retention clock.

**Matching.** A traveller is suggested only when exactly one on the Job Card scores at least 0.75.
Nothing is applied automatically: staff accept the suggestion, pick another traveller, edit the
name, or dismiss the row, then press "Apply selected names".

**Retention.** Runs and their rows are deleted 30 days after the run last started, by the daily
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

**File labels.** The raw Drive file name is never stored. The row keeps a display label with every
run of four or more digits, date-like text and machine-readable runs of `<` replaced by `•`, cut to
80 characters. The parser refuses any name part that still holds digits or characters other than
letters, spaces, hyphens and apostrophes after normalisation (`no_name_found`).

**Connection lifecycle.** The connection carries a `revision` that every save, delete,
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
run's heartbeat is more than five minutes old, and the portal offers "Restart scan".

**Reconciling reruns.** Rows store the Drive file's version (or modified time). A changed file is
read again and its review reset, including a row already applied; a file gone from the folder is
marked removed and hidden from review and apply. A run never stores more than 300 rows: removed
rows nobody applied are reclaimed first, and files that still do not fit are counted in
`omittedFiles` and reported, never dropped silently.

**Budgets.** Files the listing says are over 10 MB are refused as `too_large_for_drive_ocr` before
any download or copy, and streamed reads stop at the same cap. Every Google request has a 20-second
`AbortController` timeout (reported as `google_unavailable`). Listings read at most five pages. A
batch starts no new file after four minutes, leaving time to delete the temporary Doc.

**Maintenance job.** `maintain_google_drive` (`jobs.maintain_google_drive`, every 15 minutes,
standard state on, initialised by the same catalog migration) retries pending revokes, then lists
tagged temporary Docs older than 30 minutes, deletes up to 25 together (a refused delete waits for
the next run), and clears the matching `tempDocNotDeleted` flags. The portal shows "Temporary copy
cleanup pending" separately from the names read.

## Consequences

- Staff stop retyping names; a person still confirms each one.
- The CRM Google account sees whatever is shared with it, so Operations share each Job Card's
  folder with that account and nothing else. Admins should use a dedicated account, not a person's.
- Drive OCR quality decides what is read. Small or blurred scans fail with a named reason.
- A second Drive integration would reuse the connection and the fetch boundary, not add another.
