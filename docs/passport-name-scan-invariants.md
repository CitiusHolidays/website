# Passport Name Scan invariants

The frozen contract for Passport Name Scan ([ADR 0021](adr/0021-passport-name-scan-from-google-drive.md))
and for the passport details it reads and the staff check of them
([ADR 0022](adr/0022-passport-details-from-the-scan-and-a-staff-check.md)), and, from 34 on, for a
trip's passports that go to the list by themselves
([ADR 0023](adr/0023-a-trips-passports-by-themselves.md)). 1 to 33 bind the scan a person starts.
Each invariant names the test that enforces it. A change that breaks one changes this list and its
test in the same commit, with a reason.

Test files:

- **I**: `convex/crm/passportNameScan.convex.integration.ts` (`bun run test:convex`)
- **A**: `convex/crm/lib/googleDriveApi.test.ts` (`bun test`)
- **X**: `convex/crm/lib/passportNameExtraction.test.ts` (`bun test`)
- **C**: `convex/crm/passportCheck.convex.integration.ts` (`bun run test:convex`)
- **G**: `convex/crm/passengerImportGuests.convex.integration.ts` (`bun run test:convex`)
- **R**: `convex/crm/dataRetention.convex.integration.ts` (`bun run test:convex`)
- **E**: `convex/crm/externalTourManagerAccess.convex.integration.ts` (`bun run test:convex`)
- **D**: `convex/crm/lib/passportDetailsExtraction.test.ts` (`bun test`)
- **K**: `convex/crm/lib/passportCheckRules.test.ts` (`bun test`)
- **N**: `convex/crm/lib/travellerNames.test.ts` (`bun test`)
- **P**: `src/components/portal/workspace/operations/passportNameScanPresentation.test.ts` (`bun test`)
- **M**: `src/components/portal/workspace/operations/PassportNameScanModal.mounted.test.jsx` (`bun test --isolate`)
- **W**: `src/components/portal/workspace/operations/PassportCheck.mounted.test.jsx` (`bun test --isolate`)
- **S**: `src/components/portal/settings/GoogleDriveConnectionPanel.mounted.test.jsx` (`bun test --isolate`)
- **T**: `convex/crm/tripPassports.convex.integration.ts` (`bun run test:convex`)
- **V**: `convex/crm/tripPassportReview.convex.integration.ts` (`bun run test:convex`)
- **U**: `convex/crm/tripPassportCleanup.convex.integration.ts` (`bun run test:convex`)
- **Q**: `convex/crm/tripPassportsRandom.convex.integration.ts` (`bun run test:convex`)
- **L**: `convex/crm/tripPassportsLarge.convex.integration.ts` (`bun run test:convex`)
- **Y**: `convex/crm/lib/passportDecision.test.ts` (`bun test`)
- **Z**: `convex/crm/lib/steadyWrites.test.ts` (`bun test`)

## Connection and revocation

1. **One durable connection row.** `googleDriveConnections` holds one row that is never deleted;
   disconnect forgets the account and keeps the row. *I: "disconnect revokes the grant at Google
   and keeps a forgotten connection row".*
2. **Generation only grows.** Every save, disconnect and `needs_reconnect` mark bumps
   `generation`; `invalid_grant` marks only the generation that failed. *I: "invalid_grant marks
   only the connection generation that failed".*
3. **Revoke pending is derived, not stored.** The state is `revoke_pending` exactly while the
   `googleDriveRevocations` queue is non-empty, even while connected (Google revokes a user's
   whole grant); scans and connecting are refused meanwhile. *I: "a failed revoke stays queued,
   blocks scans and connecting, and is retried until Google confirms"; "a revoke queued while
   connected pauses scans: revoke_pending comes before connected"; S: "while Google has not
   confirmed a revoke, connecting waits and an Admin can retry".*
4. **No connect while a revoke is pending or in flight.** Starting a sign-in is refused with the
   "finishing the disconnect from Google … myaccount.google.com/permissions" message. *I:
   "connecting is refused while a disconnect's revoke is in flight" (paused fake revoke).*
5. **The save step refuses a changed connection.** A sign-in stores its grant only if the
   generation it saw is unchanged, nothing is queued and the connection is not connected;
   otherwise its grant goes on the revoke queue. *I: "a sign-in Google answers after a disconnect
   is refused, and both grants are revoked" (paused fake revoke).*
6. **One sign-in at a time.** A newer start replaces an unused one; one whose code is being
   exchanged blocks new starts for up to ten minutes. *I: "one sign-in at a time: a newer start
   replaces an unused one, a finishing one blocks"; S: "waits while another Google sign-in is
   finishing".*
7. **Every post-exchange refusal goes through the durable revoke queue.** *I: "a grant missing a
   scope is refused and goes through the revoke queue"; "a grant whose account Google cannot name
   is refused and revoked"; "a grant finished after its Admin was demoted is refused and
   revoked".*
8. **OAuth state is single-use, ten minutes, bound to an active exact Admin.** *I: "a state works
   once"; "a state expires after ten minutes"; "a state is refused when the Admin who started it no
   longer holds Admin"; "an unknown state never reaches Google".*
9. **Tokens never leave the server.** The refresh token is stored encrypted and never returned; the
   callback redirects with a one-word outcome. *I: "an Admin connects; the refresh token is stored
   encrypted and never returned"; "the callback route redirects to Settings with a content-free
   outcome".*
10. **Revoke retries pick eligible rows before the batch.** The automatic retry takes due,
    non-exhausted rows (`by_exhausted_and_nextAttemptAt`) and only then its bounded batch. *I: "the
    automatic retry selects due, unexhausted grants before taking its batch"; "the maintenance job
    retries a pending revoke after its backoff".*
11. **Exhausted revokes are shown for a manual revoke.** After 20 automatic attempts a grant is
    listed for Admins as "revoke by hand at Google"; Retry still tries it. *I: "a grant whose
    automatic retries ran out is shown for a manual revoke, then cleared by Retry"; "a grant to revoke
    by hand is listed however many others wait before it"; S: "lists grants
    whose automatic revokes ran out, to revoke by hand at Google".*
12. **Only an exact Admin manages the connection.** Directors and signed-out callers are refused
    every connection endpoint, including clearing leftover Doc records. *I: "only an exact Admin
    starts, reads or removes the connection"; "only an exact Admin retries revokes"; "Directors and
    signed-out callers are refused every Admin-only connection endpoint".*
12a. **Configured means every value a sign-in needs.** The OAuth client ID and secret,
    `ENCRYPTION_KEY` and `CONVEX_SITE_URL` must all be set. Without `ENCRYPTION_KEY` a queued
    revoke is not attempted and keeps its attempts and schedule; Retry says Drive is not set up.
    *I: "reports not configured, without crashing, when the client env vars are missing"; "reports
    not configured, and refuses to start, when ENCRYPTION_KEY %s"; "not configured without
    the backend address Google returns the sign-in to"; "without ENCRYPTION_KEY a queued revoke is
    not attempted, keeps its attempts, and Retry says so".*

## Temporary OCR Docs

13. **Recorded before export.** Each temporary Doc's Drive id, account, generation and run are
    recorded before it is exported; a Doc that cannot be recorded is deleted at once. *A: "copies,
    records the Doc before exporting it, and always deletes it"; "deletes a Doc it cannot record at
    once, then reports the failure".*
14. **Cleanup works only from recorded ids, with the creating account.** A record is cleared only
    after Google confirms the delete or answers 404. A Doc whose creation answer was lost has no known
    id. (Changed 31 Dec 2026: such a Doc used to stay in Drive.) Every temporary Doc carries private
    marks only this app can set and search for: the server that made it, and the time. A server looks only
    for its own, because the test server and live can use one Google account. The job, and a disconnect
    before it leaves the account, look for marked Docs the connected account owns and record them. The
    job takes only those older than 30 minutes. A Doc without the marks, or one somebody else owns, is
    never touched. *I: "a Doc whose creation answer was lost is found by its mark and deleted, and no
    other"; "a lost Doc of another server on the same Google account is left
    alone, also at a disconnect"; "a lost Doc Drive will not delete is recorded once, and backs off like the others"; "a
    disconnect records a lost Doc first, so an Admin sees it in the account left behind"; "a disconnect
    goes on when Drive cannot be asked for lost Docs"; T: "a temporary copy whose answer was lost does
    not stay in Drive"; A: "marks every temporary Doc it makes, copied or imported"; I: "a Doc
    Drive would not delete stays recorded until the cleanup job deletes it with its account"; A:
    "deletes a recorded Doc by id, counts one already gone as deleted, and reports a refusal".*
14a. **Cleanup backs off and gives up like the revoke queue.** A Doc Drive refuses to delete
    waits longer before each try (`attempts`, `nextAttemptAt`); the job selects due, non-exhausted
    rows through `by_accountEmail_and_exhausted_and_nextAttemptAt` before its bounded batch, so
    refused Docs never starve the rest. After 20 tries it is shown to Admins to delete by hand.
    *I: "Docs Drive keeps refusing back off, so a deletable Doc behind them is still cleaned up";
    S: "clears leftover copies only after the Admin confirms deleting them in Drive".*
15. **A Doc in a disconnected account is kept and shown.** Settings reads leftovers per account
    through the index, at most 10 accounts and 200 Docs each. *I: "a Doc left in an account that
    is no longer connected is kept and shown to Admins"; "leftover Docs are read per account
    through the index, bounded in accounts and Docs"; S: "tells an Admin how many temporary copies
    are left in an account that is no longer connected".*
15a. **An exact Admin clears leftover records after deleting the Docs in Drive.** Confirm-gated.
    For an account the CRM is not connected as, every record is cleared; for the connected account,
    only the ones cleanup gave up on (the job still owns the rest). *I: "an exact Admin clears a
    disconnected account's leftover Docs after deleting them in Drive"; S: "clears leftover copies
    only after the Admin confirms deleting them in Drive".*
16. **A superseded attempt never exports.** The attempt is checked before the copy and again before
    the export. *I: "an attempt superseded while its Doc is created never exports it, and the Doc is
    deleted"; A: "creates no Doc when the work is no longer wanted"; "deletes, without exporting, a
    Doc whose work ended while Drive created it".*

## What a scan stores

17. **File names never leave the Drive action.** Rows carry an ordinal (Drive-name order) and the
    Drive file id; the portal shows "Passport N of M" with a Drive link built from the id. *I: "rows
    carry an ordinal and the Drive file id; the raw file name never leaves the action"; P: "a row is
    labelled by its place in the folder and opens from its Drive id"; M: "labels each row by its
    place in the folder and links it to Drive, never by file name".*
18. **Only the name is stored in the clear.** The other passport fields are encrypted in the Drive
    action, before any mutation. A row waiting for review holds their ciphertext, which fields were
    read and warning codes; the portal gets the last two. MRZ and OCR text are never stored, and none of it is
    logged. (Until ADR 0022 the other fields were not read at all.) *I: "reads names, records
    per-file failures, and stores nothing else in the clear"; C: "a row holds the details as
    ciphertext beside the fields read and the warnings"; "a page whose name alone can be read holds
    no ciphertext"; "a scan, an apply and a check leave no passport detail in any table, scheduled
    call or log".*
18a. **A file read again keeps nothing of the old reading.** *C: "a changed file replaces the
    details, their warnings and the review revision"; "a changed file whose name can no longer be
    read keeps nothing of the old reading".*
18b. **The parser leaves a field out rather than repair it.** No letter is read as a digit or a digit
    as a letter. A field that fails its check digit is absent, and so is every field of a file that
    shows more than one passport. *D: "never reads a letter as a digit or a digit as a letter"; "in a
    checked field or its digit makes that field absent and leaves the others"; "in one file is
    refused whole, however much of each was read".*
18c. **What the page cannot confirm comes with a warning.** This covers the number, nationality, date
    of birth, sex, issue date and expiry date. A value with a warning can be wrong. *D: "in a printed
    date, number or sex never gives a wrong value without a warning"; "several at once never give a
    wrong checked value without a warning"; "a birth year that fits two centuries is settled by the
    printed date, or warned about"; C: "keeps the scan's warnings with the details".*

    **Known limit, not an invariant:** the place of birth and the place of issue can be wrong with no
    warning. Each is printed once and nothing on the page can confirm it, so staff compare both with
    the document every time.
18d. **A scan row holds encrypted details only while it waits for review.** They go when the row is
    applied or dismissed or its file leaves the folder, and a rescan brings none back. *C,
    "encrypted details leave the scan rows": "as soon as a row is %s, and a rescan brings none back"
    (applied, dismissed, gone from the folder); "a row applied or dismissed still says which details
    were read".*
18e. **A deleted passport or guest leaves no encrypted details in the rows that are theirs.** For a
    passport these are the rows applied to its guest, and any not applied to somebody else with the
    same number. A row only suggested for the guest keeps its details when both numbers can be read
    and differ, and loses them otherwise. For a guest who was deleted or anonymised, every row applied
    to or suggested for them goes too, and stores no details again until Drive gives its file another
    version. Every way to delete a passport or a guest calls `forgetScannedDetails`; a deleted Job
    Card takes its rows with it (23). *C, same group: "the row waiting for that guest keeps none, and
    other guests' rows do"; "a waiting row that %s keeps none either"; "a row only suggested for them
    keeps another passport's details"; "a row only suggested for them keeps none when %s"; "applying
    the same row again saves nothing"; "another version of the file is read, and reviewed, as a new
    one" (each for a passport deleted by staff and by retention); "a row that %s keeps no details
    until its file changes in Drive" (each for a guest deleted alone, in bulk and anonymised); "a new
    version of a deleted duplicate's file gives its details to the guest who stays"; "a guest deleted
    while the file is being read leaves none in its row"; "a full folder's rows are cleared for a full
    batch of guests at once".*
19. **One validator for every name write.** OCR names and staff-edited names pass the same
    server-side check (NFC-normalized; letters and combining marks in any script, space, hyphen,
    apostrophe, length cap) before any write to a result, traveller or activity message. *X:
    "normalizes a name of letters, spaces, hyphens and apostrophes in any script"; "accepts
    combining marks, so Devanagari and decomposed Latin names are names"; "refuses document
    numbers, dates, MRZ text, contact details and markup"; "requires a name and caps its length"; I:
    "staff-edited names that are not names reach no table and no activity message"; "an OCR result
    that is not a name is recorded as no name found, never stored".*
19a. **Hostile OCR text is bounded.** Exported text over 256 KB is refused as `ocr_failed` (apart
    from the 10 MB source cap), and only lines short enough to be MRZ and holding `<<` meet the
    bounded MRZ pattern, so a 1 MB line is read in milliseconds. *A: "refuses exported text too
    long to be a passport page, and deletes the Doc"; X: "a 1 MB line built to make the MRZ pattern
    backtrack is read quickly"; "a real MRZ next to a 1 MB noise line is still read".*

## Authority and binding

20. **Scan authority.** Starting, restarting, reading, applying and dismissing need `manage:visa`
    from an office role and the office grant on that Job Card; never a Tour Manager or external
    tour manager, and never the Tour Manager grant of someone who also holds an office role. *I:
    "refuses Tour Manager, external tour manager, and staff without manage:visa"; "restarting is
    refused without scan authority"; "an Operations executive is refused every scan endpoint on a
    Job Card they do not own"; "Operations plus Tour Manager, assigned only as Tour Manager, cannot
    scan that Job Card".*
21. **Binding re-checks current authority and the Job Card.** The listing re-checks the starter's
    authority (and the rebind role for a move) and that the Job Card exists before binding. *I: "a
    starter who loses passport authority before the listing fails the run"; "a Job Card deleted
    before the listing fails the run and binds nothing"; "a starter who loses rebind authority
    during a folder move keeps the old folder bound".*
22. **One folder, one Job Card.** *I: "binds the folder at the first scan and refuses it for another
    Job Card"; "moving a Job Card to another folder needs an Admin or Operations Head"; "the worker
    re-checks the binding before reading a batch".*
23. **Deleting a Job Card releases its binding in the same transaction.** The binding is gone
    before any scheduled cascade step runs. *I: "deleting a Job Card releases its folder for
    another Job Card".* The cascade deletes its scans first and then their rows and applications, so a
    scan still under way records nothing more. *C: "a deleted Job Card leaves no scan, row or
    application, and other Job Cards keep theirs"; "a scan under way when its Job Card is deleted
    leaves nothing either".*

## Listing

24. **A listing fails closed.** A page that errors, is malformed, oversized or truncated fails the
    run and is never read as an empty folder. *I: "a second page that is %s fails the run (%s) and
    marks nothing removed" (error, malformed, oversized, truncated); A: "fails closed when the
    second page is %s (%s), never returning a shorter list"; "fails closed on a malformed first page instead of reading it as an
    empty folder".*
25. **Rows are marked removed only after a complete listing.** *I: "a complete listing over two
    pages marks a file gone from the folder as removed"; "a capped listing marks nothing removed and
    counts the files that did not fit".*
26. **At most 300 rows; the rest are counted.** *I: "lists at most 300 files and says when the
    folder holds more"; "never stores more than 300 rows for a run and counts the files that did not
    fit".*

## Review and apply

27. **Apply binds to the reviewed revision.** Each row's `reviewRevision` bumps on every re-read;
    apply names the revision it reviewed and a mismatch is refused ("This passport was re-read;
    review again."). *I: "a review made before the file was read again is refused; the fresh review
    applies"; "two reviewers of one revision: the second replays the same names or is refused"; P:
    "edits made against an earlier revision are dropped once the file is read again"; M: "reviews
    names, lets staff edit and match them, and applies only ticked rows".*
28. **Confirmations cover the submitted values only.** `reconfirm` and `confirmClear` travel only
    for the exact revision, traveller and names staff confirmed. A row refused for the second
    reason after the first answer is asked about in the same Apply, and confirming changes only the
    confirmed rows' drafts. *P: "apply carries the confirmations staff gave for these exact values,
    and only those"; "changing the traveller or a name after confirming voids the confirmation"; M:
    "asks before naming an already-named traveller again, then resends with that confirmation";
    "asks a second question in the same Apply when the resent row needs another confirmation"; "an
    edit made while a confirmation is open is kept after confirming".*
29. **Application attribution survives a reset.** Who applied a row to which traveller is kept in
    `passportNameScanApplications`, apart from the review state. *I: "who applied a row survives a
    re-read, so another row naming that traveller needs reconfirming"; M: "says which traveller a
    re-read row was applied to before".*
30. **Server-side apply checks.** *I: "refuses a row that was not read or is no longer pending
    review"; "an applied row replays only for the same traveller and names"; "refuses two rows that
    name the same traveller in one request"; "a traveller another applied row named needs explicit
    reconfirmation"; "refuses to clear a stored given name or surname unless the row confirms it";
    "refuses a traveller on another Job Card and leaves them unchanged".*

## Passport details and the staff check

30a. **A scan never replaces stored details.** Applying a row saves its details in the same
    transaction as the name, unchecked, and only when the traveller has none. Details that cannot be
    opened count as stored. A refused or repeated apply writes none. *C: "saves the details as the
    traveller's, unchecked, with the names"; "never touches passport details the traveller already
    has"; "never touches stored details that cannot be opened"; "fills in a scan uploaded without
    details, and keeps the file"; "a refused or repeated apply writes no details"; "%s cannot apply
    details where they cannot scan".*
30b. **Opening a check needs passport read authority and leaves a record.** The fields are returned
    only with a `passport_details_opened` activity entry, and each open counts on the limit that
    slows passport downloads. *C: "shows the fields, the warnings and who checked, and records the
    access"; "%s gets nothing, and no access record"; "an Operations executive opens only the Job
    Cards they work on"; "counts on the limit that slows passport downloads".*
30c. **Deciding needs the scan authority, the reviewed revision and the reviewed name.** A decision on
    an older revision, or on another name than the traveller has now, is refused and changes nothing,
    with or without a stored record; a revision never comes back, even after the passport is deleted.
    *C: "%s cannot decide where they cannot scan"; "a decision on an older revision is refused and
    changes nothing"; under "is refused when the traveller has another name than the one shown":
    "without a stored record", "with one", "when a sheet of names only fills in the surname and
    given names" and "and not for another letter case or spacing"; "a deleted passport's revision
    never comes back"; W: "Renamed while open: it says so, and opens again under the new name"; K:
    "grows with every change, also within one millisecond or a clock set back".* The decision keeps
    naming who made it after they were removed from the staff, until a change ends the check. *C, "who
    checked a passport": "is still named on a %s passport once they have left the staff"; "goes by the
    name they have now while they are staff"; "goes with the decision, and a decision from before it
    was kept stays unnamed".*
30d. **Verified needs a complete, possible set and a number nobody else on the Job Card has.** The
    same number is found whatever its spacing or letter case, in records from before numbers were
    hashed, and when thousands of records share one filler value. Only the place of birth may be
    missing. An expired passport can be verified. A correction needs a
    reason from the fixed list and takes an incomplete set. Neither takes a birth or issue date after
    today, by the day in India. *K: "a birth or issue date after today is refused, and an expiry date
    is not"; C: "a birth or issue date that has not come yet in India is refused, whatever is
    decided"; K: "every other field is needed, by its
    name"; "each value must be one a passport can print"; "birth comes before issue, and issue before
    expiry"; C: "a number another traveller on the Job Card holds is refused by name"; "finds the same
    number on the Job Card"; "a word in place of a number is nobody's duplicate"; "an expired
    passport can be verified"; "a correction needs a reason, keeps the file and takes incomplete
    fields".*
30e. **Verified never outlives what was verified.** A new scan, a deleted scan, an import with another
    passport number, or another surname, given names or full name (by an edit, an import or an applied scan)
    puts a decided check back to pending and names nobody as the checker. A check open at that moment
    is refused as stale. *C, "a verified check goes back to pending": "when a new scan is uploaded,
    with or without details"; "when the scan is deleted"; "when an import brings other details, and
    not when it repeats them"; "when staff change %s, and the details stay"; "when an import repeats
    the details under another name"; "when another passport's name is applied from a scan"; "a new
    name also ends a correction, and refuses a decision on the old name"; "a new name keeps the
    scan's warnings with the unchecked details".* A sheet row that does this
    to a verified passport says so in the preview and in the result. *G, "when the row also changes
    the name": "say that a verified passport needs a new check, for a row that %s"; "say nothing of it
    when nobody had verified the passport".*
30f. **Saying the same thing again leaves the check alone.** Letter case, extra spaces, and a full
    name spelled surname first are the same name. Filling in a surname or given names for the first
    time is not. *C: "and never because a save leaves the name as it was"; "and never because the
    same scan is applied again"; N: the "sameTravellerName" tests.*
30g. **The traveller's copy of the status goes with the passport.** Retention clears
    `travellers.passportCheckStatus` when it deletes the passport and when it anonymises the
    traveller. *R: "deletes the scan and encrypted details; keeps the status word and the traveller";
    "strips personal fields but keeps the row, the counts and the financial links".*
30h. **Only passport readers see or filter the status.** Anyone else gets an empty status for the
    row. *C: "shows and filters the check"; "tells a tour manager nothing, by value or by filter"; E:
    "their own group's rows only, with no passport data on any of them".*
30i. **A sheet row without passport details changes no passport, and does not double its guest.** A
    row with no passport number also matches the one guest on the Job Card whose surname and given
    names agree, in either order. *G: "updates the one guest stored with %s"; "changes and adds
    nobody when two fit, and adds a guest when a name differs"; "keeps the stored passport and check,
    and marks nobody Received"; "a row with another number than the guest's adds a guest".*

30j. **Details lead back to the Drive scan they were read from, and to nothing else.** Only the opened
    check returns the file's Drive id, and only when the CRM stores no scan. The window shows the
    picture, which the server brings, and no Drive address (changed by ADR 0023, 31 Dec 2026). A staff decision and a
    new name keep it. It goes when other details replace the ones it belonged to, and with the
    record when the scan is deleted, or when retention deletes the passport or anonymises the
    traveller. No list row, sheet, activity entry or error holds it. *C, "the scan in Google Drive
    that the details came from": "opens with them, and stays through a decision and a new name";
    "gives way to a scan stored in the CRM"; "is not there for details that came another way"; "goes
    when %s"; "is told by the opened check alone: no list row, sheet, record of access or error"; R:
    "deletes the scan and encrypted details; keeps the status word and the traveller"; "strips
    personal fields but keeps the row, the counts and the financial links"; W: "A passport that only
    Google Drive has is shown to someone %s"; "A scan stored in the CRM shows as before,
    with no way to Google Drive".*
30k. **The list says `pending` exactly where there is something to check.** That is wherever a scan or
    details are stored, with or without an expiry date, and never because of `Received` alone, which
    answers `none`. A row from before the traveller's copy said `pending` is read by its scan or
    expiry date, as before. The filter, the column and "Check next traveller" use this answer. Staff
    read "Not checked" for it in the list, the filter, the record and the check window. *C:
    "tells details saved without an expiry date from a passport marked Received by hand"; "says
    pending again after a new name, and nothing once the passport is deleted"; "answers for a row
    from before it was told as the list did then"; W: "Each traveller shows the check apart from the
    scan, and none where nothing came in"; "The next traveller can be one whose details came without
    an expiry date, never one marked by hand"; `src/lib/portal/listFilterConfig.test.js`: "The passport
    check filter says Not checked and still asks for pending".*

30l. **A sheet or an upload never silently loses saved details.** Another number replaces the set, and
    no old expiry date outlives it. The same number or none leaves verified details as they are, and
    changes only the fields it carries in details nobody verified, with the warnings and the Drive
    scan kept. Typed details beside a new scan do the same to any stored set. The preview and the
    result say it in the same words, by field name and never by value. Details that cannot be opened
    stay. *G, "the saved passport details of the guest a row updates": "stay verified when a row with
    %s differs from them"; "%s, take the fields the row carries and keep the others"; "give way to
    another passport number, and leave no old expiry date behind"; "say nothing when the row repeats
    them"; "stay when they cannot be opened, and the row says so"; "keep what two rows of one sheet
    each bring"; C: "when one other field is %s, and every other field stays"; "and another number
    typed beside a scan replaces the whole set".*

30m. **A name never overwrites another guest's passport.** A row that neither its number nor its
    import key ties to a guest, and whose name is that of several guests, changes none of them and
    adds nobody, and says why, also when it has a number that nobody has. The same name is the same
    full name, or the same surname and given names in either order. An import key that holds only a
    name counts as a name. A row with a number that nobody has is refused as well when the guest it
    fits has their own number on another row of the same sheet, in any batch. *G: "a row without a
    number changes neither and adds nobody, with a reason"; "a row whose number nobody has changes no
    guest when %s has a number"; "a row finds its guest by a number saved before numbers were
    hashed"; "finds its guest when %s"; "a row recognised by its number or its import key still
    updates its own guest"; "a guest the same sheet adds or renames counts too, for a row with %s";
    "the preview and the import tell the same story"; `src/lib/portal/passengerImportWeakMatch.convex.integration.ts`,
    "a sheet row that only a name ties to a guest": "is refused when the guest it finds has an import
    key that holds only the name"; "is refused when a ticketing sheet has a number nobody has for one
    of two such guests"; "is refused when another guest has the full name %s"; "is refused when it
    stands %s the row with that guest's own number"; "is refused when the guest's own number stands
    in another part of a long sheet"; "is refused when birth date and contact point to a guest whose
    own number is on another row"; "still brings a passport typed for the one guest who has the
    name"; "still finds its guest by a name-only key after staff gave them another name"; "changes
    nothing when an exported sheet comes back as it was"; `src/lib/portal/passengerImportClient.test.ts`:
    "Gives each batch the passport numbers of the others, once each"; the import window: "Says which
    rows a sheet cannot place, and which saved passport details it keeps".*

## Attempts, stalls and retention

31. **Work from an old attempt does nothing.** *I: "a stalled scan can be restarted, and work from
    the old attempt does nothing".*
31a. **A file whose read never finishes cannot stop the scan again.** A queued row is marked with
    the attempt that began reading it; the next batch fails a row still marked as
    `read_interrupted`, and later listings do not re-queue it until the file changes in Drive. A
    read that finishes after its attempt ended clears the mark. A file whose read throws is
    recorded as `ocr_failed` and the batch goes on. *I: "a file whose read never finishes is
    skipped after a restart, and the rest are read"; "an attempt superseded while its Doc is
    created never exports it, and the Doc is deleted".*
31b. **A rate-limited batch stops.** After Drive answers `drive_rate_limited` the batch sends no
    further file; the rest wait for the paused next batch. *I: "a batch sends no further file after
    Drive asks to slow down".*
32. **Stall is re-evaluated on a timer; the server decides.** Queries expose `heartbeatAt`; the
    modal re-checks at the threshold, at once if a heartbeat arrives already past it, and restart
    re-checks on the server. *M: "re-checks a running scan at the stall threshold without waiting
    for the server"; "a running scan whose heartbeat is already past the threshold shows as stalled
    at once"; P: "the modal's stall threshold matches the server's"; I: "a stalled scan can be
    restarted, and work from the old attempt does nothing".*
32a. **A refused Job Card is a message, not a crash.** If the server refuses the scan queries, the
    modal says so in place; an empty Job Card list explains itself. *M: "a Job Card the server
    refuses shows a plain message in the modal instead of crashing"; "explains an empty Job Card
    list".*
33. **Retention purges runs, rows and applications 90 days after the trip, by the passport scan
    rule; temp-doc records are never purged by retention.** A trip whose Job Card
    has no date keeps its scans, a Job Card ends on the latest of its own dates and its batches, and a run whose Job Card is gone is purged. (Changed 31 Dec
    2026 by the owner, from 30 days after the scan last started.) *I: "purges scans once the trip ended
    more than 90 days ago, with their rows, and keeps temp-Doc records"; "follows the trip's dates,
    not the scan's"; "a scan with more rows than a page finishes on a later run, and recent scans are
    never read into"; "matches a plain recount over random trips, batches and dates"; C: "the
    details go with the row 90 days after the trip"; I:
    "retention and Drive cleanup run once the catalog migration initialises them".*

## A trip's passports, by themselves (ADR 0023)

**Q** drops, breaks, edits, undoes and deletes in a random order and then checks 34 to 41 against what
is stored. It runs cases 1 to 12; `RANDOM_CASES=13-200` runs others.

34. **One folder per Job Card.** Its id is reserved and stored before it is made, so a lost reply, a
    repeat or two workers at once make one. It never holds up the Job Card. *T: "a reply lost and a
    retry make one folder"; "two passes side by side make one folder"; "follows the client's name, and
    never holds up the Job Card"; "waits while Drive is away, and catches up once it is connected";
    "another account: open trips get a new folder there, ended ones and the old folder stay"; "a folder
    somebody put in the bin is replaced, and the file goes to the new one".*
35. **A clear passport applies itself, and only a clear one.** One pure function decides, inside the
    transaction that writes. *Y: every rule on its own; T: "40 files: 35 travellers without a click, 3
    doubtful and 1 other page waiting, nobody twice"; L: "300 passports go from drop to list without a
    person touching one".*
36. **Two people never become one, and one never becomes two.** *T: "father and son with one name and
    two numbers are two people"; "twins with names a letter apart never merge"; "two readings of one
    passport at the same moment make one traveller"; "one listed name, two passports in it: the second
    waits"; "the same file twice, and a whole drop repeated, count once".*
37. **Nothing somebody typed is replaced.** A value that differs waits for a person, who is asked
    before it changes. *T: "a typed traveller is completed, and everything typed stays"; "another birth
    date typed by staff waits, and stays as typed"; V: "picking a traveller with other values asks
    first, and undo gives those back".*
38. **An automatic passport is Not checked.** Settling a waiting one beside its picture is the staff
    check only when the fields are complete and possible and the number is nobody else's. *V: "settling
    a complete passport is the staff check; a wrong click is taken back whole"; "confirming with fields
    missing makes the traveller, unchecked, and leaves a record".*
39. **Every step asks again.** The switch and the authority of whoever dropped the file are read in each
    transaction that writes, and a step names the claim it works on. *T: "the uploader loses access half
    way: nothing more is written until somebody takes over"; "each step asks again: access lost, or
    another worker's turn, writes nothing"; "the switch: off half way stops cleanly, on again goes on;
    off means refused"; V: "nobody without the authority sees, opens, uploads or undoes anything".*
40. **No file is lost and none stops the rest.** *T: "lost and refused replies lose no file and make no
    second one"; "a worker that dies is replaced, and one bad file never stops the rest"; Z: "a mutation
    that lost its race is sent again until it is written"; "a refusal is an answer, and is not asked for
    twice".*
41. **Undo gives back what was there, or is refused.** *V, "undo of an automatic step": "removes a
    traveller it made, and the passport waits with its picture"; "keeps a traveller staff worked on
    since, without the passport"; "puts a completed traveller back as staff had them"; "is refused once
    somebody checked the passport"; "not a passport, and back"; and "Not a passport taken back has its
    name and details again".*
42. **Files put into the folder are found, and an incomplete listing changes nothing.** *U: "are found by
    the next sweep, read once, and told to the trip's owner"; "a listing cut short changes nothing, and
    an ended trip is not looked into".*
43. **The picture stands beside the details, or the window says why not.** *V: "from the CRM's copy, from
    Drive alone, gone from Drive, Drive off, and never had one"; "an iPhone photo is a JPEG here and in
    Drive"; "uploaded in the check window: kept, read for the window, and copied to the folder"; "a file
    that is no passport type, or too large, is refused with the reason".*
44. **Nothing is stored in the clear but the name.** Uploads are encrypted in memory before they are
    stored. No log, error, bell or activity entry holds a passport value, a file name or a Drive id; the
    bell holds no name either. *U: "no log and no error ever names a passport, a person, a file or an id
    in Drive"; "goes to the dropper and the trip's owner, only while they may see passports".*
45. **90 days after the trip all of it goes, and nothing that is not the CRM's.** *U: "on day 90 all is
    there; on day 91 rows, copies, files and folder are gone"; "a trip moved later keeps everything, and a
    paused job deletes nothing"; "somebody else's file stays theirs: the folder stays, and an Admin is
    told"; "a folder somebody linked by hand, and what is in it, is never touched"; "a %s takes its file
    in Drive with it"; "a Job Card takes its folder and everything in it, switched off or not"; "a
    traveller deleted while the file is on its way leaves nothing in Drive"; S: "lists the
    passports only a person can delete, and clears them after a yes".*
46. **A passport on the wrong trip can be taken off it whole.** Every copy the CRM made goes at once; the
    person made from it goes unless staff worked on them; somebody else's file stays. *X
    (`crm/tripPassportWrongTrip.convex.integration.ts`), "a passport that is not for this trip" and "not a
    passport: undone for some minutes, then its copies go, and it can be dropped again". Deleting a guest or
    their passport takes what is on them, and nothing that waits.* `crm/tripPassportNamesake.convex.integration.ts`.
47. **Trip passports never run without what deletes them.** *`crm/lib/controlsKeptTogether.test.ts`;
    `crm/operationalControls.convex.integration.ts`, "Trip passports and what deletes them".*
48. **A write that arrives twice deletes no picture in use, and another Google account loses no file.**
    *X: "a write that is sent twice"; "another Google account".*
