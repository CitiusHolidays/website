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
Settings with a one-word outcome only. Disconnect revokes the grant at Google, then deletes the row.
Google answering `invalid_grant` marks the connection `needs_reconnect`. Missing
`GOOGLE_DRIVE_CLIENT_ID` or `GOOGLE_DRIVE_CLIENT_SECRET` shows "not set up" and never fails a page.

**Drive's own OCR, no new provider.** Each file is copied into the CRM account's Drive as a Google
Doc with the English OCR hint (`files.copy`, `ocrLanguage=en`), exported as `text/plain`, and the
temporary Doc is permanently deleted in a `finally` step (three attempts; a failure is recorded as
`tempDocNotDeleted` and counted on the run). If Drive refuses the copy for scope reasons, the file is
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
active run; a run with no progress for 15 minutes counts as stalled. Scanning the same folder again
reuses its run and rows, re-reads only rows that failed and are still pending, and restarts the
retention clock.

**Matching.** A traveller is suggested only when exactly one on the Job Card scores at least 0.75.
Nothing is applied automatically: staff accept the suggestion, pick another traveller, edit the
name, or dismiss the row, then press "Apply selected names".

**Retention.** Runs and their rows are deleted 30 days after the run last started, by the daily
`purge_passport_name_scans` job under Live Feature Controls (on by default, like the other purge
jobs).

## Consequences

- Staff stop retyping names; a person still confirms each one.
- The CRM Google account sees whatever is shared with it, so Operations share each Job Card's
  folder with that account and nothing else. Admins should use a dedicated account, not a person's.
- Drive OCR quality decides what is read. Small or blurred scans fail with a named reason.
- A second Drive integration would reuse the connection and the fetch boundary, not add another.
