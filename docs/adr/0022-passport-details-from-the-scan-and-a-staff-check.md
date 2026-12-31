# ADR 0022: Passport details from the scan, and a staff check

- Status: Proposed (Dec 2026)
- Scope: Passport Name Scan, Passport Documents, the traveller list, spreadsheet imports and
  retention, in the Convex modules `crm/passport`, `crm/passportCheck`, `crm/passportCheckActions`,
  `crm/passportDetailsWrite`, `crm/passportNameScan*`, `crm/passportScanRowDetails`,
  `crm/importProcessor` and
  `crm/lib/{passportCheckRules,passportDetailsExtraction,passportFields,passportPrintedFields,travellerNames}`
- Supersedes: the "Names only" part of [ADR 0021](0021-passport-name-scan-from-google-drive.md).
  The rest of ADR 0021 stands.

## Context

The Passport Name Scan read a traveller's name from each passport and dropped everything else, so
staff still typed the number, dates, nationality, sex and places by hand. Whether typed, imported or
read from a photo, those fields can be wrong, and nothing in the CRM told a passport somebody had
compared with the document from one nobody had.

## Decision

**The scan reads the other fields too.** From the same OCR text, `passportDetailsExtraction.ts`
reads the number, nationality, date of birth, sex, place of birth, place of issue, issue date and
expiry date. The Drive action encrypts them before it calls any mutation. A scan row holds the
ciphertext, which of the fields were read, and warning codes. The portal gets the field names and
warnings with the scan, never the values. OCR text, machine-readable text and Drive file names are
still never stored.

**A scan row holds the details only while it waits for review.** They leave the row as soon as it is
applied or dismissed, or its file is gone from the folder, so scanning the folder again never keeps
them longer. Until then they go with the row, 90 days after the trip ends.
*Changed 31 December 2026 (owner decision): the row used to go 30 days after the scan last started
([ADR 0021](0021-passport-name-scan-from-google-drive.md), Retention).*

When a passport is deleted, by staff or by retention, its encrypted details leave the Job Card's scan
rows in the same transaction: the rows applied to that guest, and any row not applied to somebody else
that holds the same number. A row only suggested for the guest may be another passport, as when the
wrong one was uploaded to them, so it keeps its details when both numbers can be read and differ.
When either cannot be read, its details go. The transaction opens the ciphertexts to compare them;
nothing new is stored for it.

When a guest is deleted or anonymised, every row applied to or suggested for them, or with the same
number, loses its details and is marked (`keepsNoDetails`). Reading the same version of its file again
stores no details, also when the file left the folder and came back. When Drive gives the file another
version, the mark goes and the new reading stores details, because the file may now be somebody else's
passport, or a better scan for the guest who stays. Deleting a Job Card deletes its scans with their
rows and applications.

What follows from this:

- Applying the same row again after its passport was deleted answers that it is applied already, and
  saves nothing. The details come back when the file changes in Drive and is reviewed again, or when
  someone uploads or types them.
- A row marked for a guest who is gone can still give its name to another guest, without details
  until the file changes in Drive.
- Drive changes a file's version for a rename or a new sharing setting too. Either makes the scan read
  the file, and store its details, again.
- A row that nothing ties to the deleted guest (no application, no suggestion, no matching number)
  keeps its details until the scan is deleted, 90 days after the trip.
- The mark also goes with the row. A new scan after that, or of another folder, reads whatever is still in
  Drive, so a passport that must be gone has to leave the folder too.

**Applying a name saves the details, unchecked.** Applying a row writes its details to the
traveller in the same transaction as the name, but only when the traveller has no stored details.
Details that are there, or that cannot be decrypted, are never replaced by a scan. The scan needs no
new permission for this: it already needs the passport upload authority. A traveller whose details
came from a scan shows the passport as `Received`, as after an upload or an import, although the
scan stores no passport file in the CRM.

**The details lead back to their scan.** Details saved from a scan keep that file's Drive id
(`passportDetails.driveFileId`). Opening a check returns it when the CRM stores no scan, and the
window offers "Open the scan in Google Drive" in place of the scan. The CRM fetches nothing for this
and gives nobody access: Drive decides whether the person's own Google account may open the file. A
scan stored in the CRM is shown instead, and the id is then not returned. A staff decision and a new
name keep the id, and so does a sheet that changes only some of the details. It goes when an upload
or a sheet brings another passport, and with the record when the scan is deleted or retention clears
it. Only the opened check tells it: never a list row, a
sheet, an activity entry or an error.

**One encrypted record.** Details from an upload, an import, a scan and a check are the same
`passportDetails` payload under `ENCRYPTION_KEY`. Stored in the clear beside it, as before, are the
expiry date (for the expiry warnings), the last four characters of the number, a hash of the number
(to find duplicates) and the Drive id of the scan they were read from. A field nobody knows is
absent.

**The number hash is keyed.** It is an HMAC-SHA-256 under a key derived from `ENCRYPTION_KEY` for this
use alone (`keyedHash` in `convex/lib/encryption.ts`, `hashPassportNumber` in the query and mutation
runtime). An Indian number is one letter and seven digits, so the last four, which stand beside it in
the clear, leave 26,000 to try: until 31 December 2026 the hash was a plain SHA-256, and anyone who
could read both columns got the number back in well under a second. Now a copy of the database is not
enough without the key. The same key makes what an import stores about its sheet (the numbers it gave
to guests, the digest of the sheet, the check value in the ids of its batches), the shared-number mark
of a passport export, and every guest's import key, which used to be saved with the number, the birth
date or the phone in it. A new `ENCRYPTION_KEY` would change every hash, as it would make every stored
payload unreadable.

*Values from before* carry no mark and the keyed ones start with `k1:`, which alone tells them apart.
`crm/personalHashRebuild:rebuild` turns the old into the new, a page a call, without opening a
passport: `bunx convex run crm/personalHashRebuild:rebuild '{"secret":"<MIGRATION_SECRET>"}'`, again
with the `next` it returns as `at` until `next` is null. It can stop, go on and run twice, and changes
no other field, date, count or result. `crm/personalHashRebuild:dryRun` with the same secret says how
many rows of each kind that would change, in counts only.

Until it is done, an import finds both: a row carries the value of before as well, inside the server
call only, and what it finds is saved keyed (`convex/crm/earlierImportValues.ts`, which says how to
remove this afterwards). The sheet of an earlier import sent again is answered from its receipts, as
before, so it changes nothing that staff did since. Two guests with one import key are nobody's, and
staff are asked.

**A person decides, and the decision is on the record.** A passport's check is `pending`,
`verified` or `correction_required`. In `passportDetails` pending is stored as the absence of a
decision, so every record from before this decision is pending and nothing had to be migrated. Staff
read it as "Not checked", because "Pending" already means a passport that has not come in.

- *Opening* a check decrypts the fields for a caller who may open the scan (`view:visa` and office
  passport read authority on the Job Card). It is a mutation, so the fields are never returned
  without the activity entry `passport_details_opened`, and it counts on the limit that slows
  passport downloads.
- *Deciding* needs the passport upload authority on that Job Card (`manage:visa` from an office role
  and an office grant). The reviewer sends the whole set of fields, which replaces the stored set.
- *Verified* means the fields match the document. It needs every field except place of birth, real
  dates in order (birth, issue, expiry), and a number no other traveller on the Job Card has. A birth
  or issue date after today, by the day in India, is refused in a correction as well. An
  expired passport can be verified: whether it is still good to travel on is another question. The
  search for the same number goes by the last four characters (`passportDetails.by_lastFour`) and
  compares the opened numbers without spaces or letter case, so it also finds records from before
  numbers were hashed, or hashed with their spaces. Nothing had to be migrated. When 100 or more
  records share a last four, it reads the first 1,500 guests of the Job Card instead.
- *Correction required* needs one reason from a fixed list. There is no free text, because people
  paste passport numbers into notes.

**A sheet or an upload never silently loses saved details.** The passport number says whose details
they are (`arrivingPassportDetails`):

- another number than the stored one is another passport, and its details replace the whole set;
- the same number, or none, beside details a person verified: a sheet changes nothing, and the row's
  message names the fields in which it differs;
- the same number, or none, beside details nobody verified: the fields that arrive win, every other
  field stays with its warnings and its scan, and the row's message names the fields that change.

Details typed beside a new scan follow the last rule even when the stored ones were verified, because
the file they were compared with is gone. The import preview decides with the same code as the import,
so both say the same. A row never replaces stored details that cannot be opened, and says so. No
message holds a value. Only a Node action can encrypt, so the mutation that finds a merge writes
nothing and hands back the stored ciphertext; the action merges and calls again, and the mutation
takes the result only if it holds the very fields it would merge itself.

**Verified never outlives what was verified.** The check compared one name and one set of fields
with one document. It goes back to pending, with nobody named as the checker, when any of these
changes:

- the scan file: a new upload, or the scan deleted;
- the details: an import that brings another passport number, or fills in or changes a field of a set
  nobody verified;
- the traveller's surname, given names or full name, whoever writes it: an edit, an import or an
  applied scan row.

A write that says the same thing again changes nothing: a sheet that repeats stored fields, or a
name that differs only in letter case, spacing, or a full name spelled surname first. Filling in a
surname or given names for the first time is a change of name. When a sheet row changes the name of a
guest with a verified passport, the preview and the import both say that staff must check the passport
again, also when the row says that the verified details stay as they are. Every change also grows the record's
`checkRevision`. A decision names the revision and the traveller's name that the reviewer opened. It
is refused when the revision has moved, and when the traveller's name is another one now, so a
decision never lands on details or a name the reviewer did not see. The name is compared by itself
because a traveller with nothing stored has no revision that could move. The refusal says which of
the two changed, and holds neither the name nor a detail.

**The list says when there is something to check.** The traveller row carries a copy of the status,
`passportCheckStatus`. The copy does say `pending`, from the moment a scan or details are stored, and
whatever clears or purges the passport clears the copy too. The list answers `none` for a traveller
without one, so a passport marked `Received` by hand is told apart from details that came in without
an expiry date. A row from before the copy said `pending` has none; its scan or expiry date then
answers for it, as the screen did before (`travellerPassportCheck`). Nothing had to be migrated.

**Only passport readers see the status.** The traveller list returns an empty status to anyone who
may not open that traveller's passport, an external tour manager included, and refuses the filter to
a caller with no office passport read authority.

**A sheet row without a number finds its guest.** Matching on the exact full name made a second
guest when the CRM had "PAT PENDING" and the sheet had surname PENDING, given name PAT. Such a row
now also matches the one guest on the Job Card whose surname and given names agree in either order,
ignoring case and spaces.

**A name never overwrites another guest's passport.** Two kinds of row are refused: they change nobody
and add nobody. The window lists them before the upload, and the import reports them, with the reason.

- *The name fits two or more guests.* Nothing in such a row says which guest it means, and the import
  used to update one of them. Guests have the same name when their full names are the same, or when
  their surname and given names agree in either order, because a sheet prints "ANNA ERIKSSON" and
  "ERIKSSON ANNA" alike. A row with a number that no guest on the Job Card has is refused too: it may
  be a new passport of either.
- *The guest's own number is on another row.* When no guest has the row's number, and the guest it
  fits by import key or name has their saved number on another row of the same sheet, the two rows are
  two people. The browser sends each batch the numbers of the others, so this covers a long sheet;
  the server hashes them on arrival and stores none.

Rows recognised by their passport number are never refused this way. A number is found with or without
spaces, and when it was saved before numbers were hashed: the few records whose last four fit are
opened and compared. Rows recognised by an import key are safe from the first refusal, unless the key
holds only a name. Such a key says no more than the name does, and counts only while nobody on the Job
Card has that full name. When only one guest has the name, a row with another number still updates that
guest.

*Left as it was:* two new people of one name in one sheet, neither yet on the Job Card, become one
guest.

## What the parser can get wrong

The parser never repairs a character, and leaves out a field that fails its check digit. That does
not make what it reads right:

- **A value with a warning can be wrong.** A warning says the page contradicts itself, that only one
  place on the page supports the value, or that a birth year fits two centuries.
- **Place of birth and place of issue can be wrong with no warning.** Each is printed once, is not in
  the machine-readable zone and has no check digit. Staff must compare both with the document every
  time.
- The composite check digit covers neither the nationality nor the sex, and a check digit cannot tell
  some characters apart (8, I and S; 5, F, P and Z). For these the parser compares the machine-read
  value with the printed one.

In one run over 40,000 made-up pages with deliberate misreadings (Dec 2026; not part of the test
suite), no number, nationality, birth date, sex, expiry date or issue date was wrong without a
warning. 151 values were wrong with one. 2,349 places were wrong with none. No real passport has been
measured. This is why nothing a scan reads counts as checked until a person has checked it.

## Consequences

- Staff correct what was read instead of typing all of it, and "Verified" names who compared it and
  when. The decision keeps that person's name beside their staff id (`checkedByName`), so it still
  names them after they are removed from the staff. While they are staff, the name they have now shows.
- The CRM holds more passport data than under ADR 0021, but in the same encrypted form and behind the
  same authority as an uploaded passport. No permission, job or Live Feature Control was added.
- The number hash, which can be reversed, is stored for more passports than before. Whether to key it
  is the owner's decision.
- A verified passport goes back to pending for a small correction of the name. That is deliberate.
- Every `pending` traveller of the list has something to check. One with no scan and no details is
  `none`, even when the passport is marked `Received`.
- Details with neither a scan nor an expiry date, stored before the copy said `pending`, stay `none`
  in the list until the next upload, import, decision or change of name. **Check details** still
  opens them.
- A Drive file that is moved to the bin or no longer shared leaves a link that Drive refuses. The CRM
  does not look, and the details stay.
- Rows a scan read before this change hold no details until the file changes in Drive.
- Scan rows and a traveller's passport share one retention period, 90 days after the trip. *Changed
  31 December 2026; this decision first left scan rows at 30 days after the scan last started.* The
  details in a scan row still go sooner in most cases, as described above.

The invariants and their tests are in
[`docs/passport-name-scan-invariants.md`](../passport-name-scan-invariants.md).
