# Passport Name Scan invariants

The frozen contract for Passport Name Scan ([ADR 0021](adr/0021-passport-name-scan-from-google-drive.md)).
Each invariant names the test that enforces it. A change that breaks one changes this list and its
test in the same commit, with a reason.

Test files:

- **I**: `convex/crm/passportNameScan.convex.integration.ts` (`bun run test:convex`)
- **A**: `convex/crm/lib/googleDriveApi.test.ts` (`bun test`)
- **X**: `convex/crm/lib/passportNameExtraction.test.ts` (`bun test`)
- **P**: `src/components/portal/workspace/operations/passportNameScanPresentation.test.ts` (`bun test`)
- **M**: `src/components/portal/workspace/operations/PassportNameScanModal.mounted.test.jsx` (`bun test --isolate`)
- **S**: `src/components/portal/settings/GoogleDriveConnectionPanel.mounted.test.jsx` (`bun test --isolate`)

## Connection and revocation

1. **One durable connection row.** `googleDriveConnections` holds one row that is never deleted;
   disconnect forgets the account and keeps the row. *I: "disconnect revokes the grant at Google
   and keeps a forgotten connection row".*
2. **Generation only grows.** Every save, disconnect and `needs_reconnect` mark bumps
   `generation`; `invalid_grant` marks only the generation that failed. *I: "invalid_grant marks
   only the connection generation that failed".*
3. **Revoke pending is derived, not stored.** The state is `revoke_pending` exactly while the
   `googleDriveRevocations` queue is non-empty; scans and connecting are refused meanwhile. *I: "a
   failed revoke stays queued, blocks scans and connecting, and is retried until Google
   confirms"; S: "while Google has not confirmed a revoke, connecting waits and an Admin can
   retry".*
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
    automatic retries ran out is shown for a manual revoke, then cleared by Retry"; S: "lists grants
    whose automatic revokes ran out, to revoke by hand at Google".*
12. **Only an exact Admin manages the connection.** *I: "only an exact Admin starts, reads or
    removes the connection"; "only an exact Admin retries revokes".*

## Temporary OCR Docs

13. **Recorded before export.** Each temporary Doc's Drive id, account, generation and run are
    recorded before it is exported; a Doc that cannot be recorded is deleted at once. *A: "copies,
    records the Doc before exporting it, and always deletes it"; "deletes a Doc it cannot record at
    once, then reports the failure".*
14. **Cleanup works only from recorded ids, with the creating account.** A record is cleared only
    after Google confirms the delete or answers 404. There is no Drive listing sweep. *I: "a Doc
    Drive would not delete stays recorded until the cleanup job deletes it with its account"; A:
    "deletes a recorded Doc by id, counts one already gone as deleted, and reports a refusal".*
15. **A Doc in a disconnected account is kept and shown.** *I: "a Doc left in an account that is no
    longer connected is kept and shown to Admins"; S: "tells an Admin how many temporary copies are
    left in an account that is no longer connected".*
16. **A superseded attempt never exports.** The attempt is checked before the copy and again before
    the export. *I: "an attempt superseded while its Doc is created never exports it, and the Doc is
    deleted"; A: "creates no Doc when the work is no longer wanted"; "deletes, without exporting, a
    Doc whose work ended while Drive created it".*

## Names only

17. **File names never leave the Drive action.** Rows carry an ordinal (Drive-name order) and the
    Drive file id; the portal shows "Passport N of M" with a Drive link built from the id. *I: "rows
    carry an ordinal and the Drive file id; the raw file name never leaves the action"; P: "a row is
    labelled by its place in the folder and opens from its Drive id"; M: "labels each row by its
    place in the folder and links it to Drive, never by file name".*
18. **No passport data but the name is stored.** Numbers, dates, nationality, sex, MRZ and OCR text
    are never stored or logged. *I: "reads names, records per-file failures, and stores names
    only".*
19. **One validator for every name write.** OCR names and staff-edited names pass the same
    server-side check (letters in any script, space, hyphen, apostrophe, length cap) before any
    write to a result, traveller or activity message. *X: "normalizes a name of letters, spaces,
    hyphens and apostrophes in any script"; "refuses document numbers, dates, MRZ text, contact
    details and markup"; "requires a name and caps its length"; I: "staff-edited names that are not
    names reach no table and no activity message"; "an OCR result that is not a name is recorded as
    no name found, never stored".*

## Authority and binding

20. **Scan authority.** Starting, restarting and reading need `manage:visa` from an office role
    and the office grant; never a Tour Manager or external tour manager. *I: "refuses Tour Manager,
    external tour manager, and staff without manage:visa"; "restarting is refused without scan
    authority".*
21. **Binding re-checks current authority and the Job Card.** The listing re-checks the starter's
    authority (and the rebind role for a move) and that the Job Card exists before binding. *I: "a
    starter who loses passport authority before the listing fails the run".*
22. **One folder, one Job Card.** *I: "binds the folder at the first scan and refuses it for another
    Job Card"; "moving a Job Card to another folder needs an Admin or Operations Head"; "the worker
    re-checks the binding before reading a batch".*
23. **Deleting a Job Card releases its binding in the same transaction.** *I: "deleting a Job Card
    releases its folder for another Job Card".*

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
    for the exact revision, traveller and names staff confirmed. *P: "apply carries the confirmations
    staff gave for these exact values, and only those"; "changing the traveller or a name after
    confirming voids the confirmation"; M: "asks before naming an already-named traveller again,
    then resends with that confirmation".*
29. **Application attribution survives a reset.** Who applied a row to which traveller is kept in
    `passportNameScanApplications`, apart from the review state. *I: "who applied a row survives a
    re-read, so another row naming that traveller needs reconfirming"; M: "says which traveller a
    re-read row was applied to before".*
30. **Server-side apply checks.** *I: "refuses a row that was not read or is no longer pending
    review"; "an applied row replays only for the same traveller and names"; "refuses two rows that
    name the same traveller in one request"; "a traveller another applied row named needs explicit
    reconfirmation"; "refuses to clear a stored given name or surname unless the row confirms it";
    "refuses a traveller on another Job Card and leaves them unchanged".*

## Attempts, stalls and retention

31. **Work from an old attempt does nothing.** *I: "a stalled scan can be restarted, and work from
    the old attempt does nothing".*
32. **Stall is re-evaluated on a timer; the server decides.** Queries expose `heartbeatAt`; the
    modal re-checks at the threshold, and restart re-checks on the server. *M: "re-checks a running
    scan at the stall threshold without waiting for the server"; P: "the modal's stall threshold
    matches the server's"; I: "a stalled scan can be restarted, and work from the old attempt does
    nothing".*
33. **Retention purges runs, rows and applications after 30 days; temp-doc records are never
    purged by retention.** *I: "purges scans 30 days after they last started, with their rows, and keeps temp-Doc records";
    "retention and Drive cleanup run once the catalog migration initialises them".*
