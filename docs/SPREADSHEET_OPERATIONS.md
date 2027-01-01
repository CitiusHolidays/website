# Spreadsheet operations

This guide is the maintained reference, explanation, and operator how-to for Citius Connect passenger-family imports and exports. It covers passenger, Traveller Master, rooming, passport, and visa workbooks, and the export-only insurance and exceptions sheets; flight workbooks keep their separate Job Card and Travel Batch flow.

## Reference

### Permissions

Convex authorizes every requested kind and fails closed for empty or unknown kind sets. Import requires the complete manage alternative; export requires the corresponding view alternative.

| Kind | Import permission alternative | Export permission alternative |
| --- | --- | --- |
| Passenger | Manage Ticketing, or both Manage Travellers and Manage Visa | View Ticketing, or both View Travellers and View Visa |
| Traveller Master | Manage Travellers and Manage Visa | View Travellers and View Visa |
| Rooming | Manage Operations | View Operations |
| Passport | Manage Visa | View Visa |
| Visa | Manage Visa | View Visa |
| Insurance | None: export only | View Travellers and View Visa |
| Passport exceptions | None: export only | View Visa |

Permissions that come only from the Tour Manager role never count, for any kind. Insurance uses the
narrowest rule that already opens both the Traveller Master and the passport sheet. The import
validators, parsers and templates know nothing of the two export-only kinds, and no permission can
import them. Import Passport still reads an insurance file as a passport sheet, because the file has
the three columns that import looks for. A guest stored by full name only then gets the whole name as
given names, and the staff check stands. No import reads an exceptions file.

Authorization is also scoped to the selected Job Card. A displayed button is not authority; each source read, operation query, and download rechecks the current actor.

### Import identity and states

The browser parses and maps the workbook, then sends 50-row requests. There is no total workbook row cap. At most three batch requests run concurrently, and every prepared row commits in its own Convex transaction.

An import has two related identities:

- The stable source digest lets the same actor reattach to the durable operation for the same Job Card and manifest.
- Convex derives each batch receipt from the Job Card, server-owned batch position, and prepared content. Randomized encrypted payload bytes are excluded from this identity, while corrected protected content changes it.

The durable operation records total, processed, remaining, created, updated, failed, room summary, terminal batch count, and status:

- `running`: at least one declared batch position has not reached a terminal outcome.
- `completed`: every position is terminal and no row remains or failed.
- `partial`: every position is terminal, but one or more rows failed or remain unresolved.

The browser sends a sheet in parts, so closing its page stops the import. `openState` on the operation says
so to everybody (`convex/crm/openImports.ts`): `under_way` while parts come in, `stopped` once none came for
two minutes, nothing once the sheet is in. `crm/openImports:listOpenSheets` gives the open sheets of a trip
with how many of how many people are in. While there is one, the trip is not complete, whatever its other
numbers say. It goes away in three ways: the same sheet is chosen again and goes on where it stopped, by
the same person or a colleague; or staff say that it is finished as it is (`finishSheetAsItIs`), which is
logged on the Job Card. Another sheet, or an edited one, does not close it. Rows that failed only for now
keep it open. `refused` counts the rows that were tried and not saved: then the trip says to put those right
first, and where the reason stands. An import that stopped before this was built is not listed.

Batch failures are classified separately:

- Retryable failures are temporary infrastructure outcomes such as timeouts, rate limits, unavailable services, or conflicts. Retry the same operation and batch identity.
- A receipt answers a request that comes twice without writing again. When the Job Card is no longer as the batch left it, the batch is read again: a guest is gone, a group the sheet names was made since, or the person uploading chose the sheet's values.
- Terminal failures are only what is known to be final: a refusal in our own words, or an error about what the sheet says. Any other error is retryable, whatever its words. Correct the source content; do not manufacture a new identity merely to bypass the receipt.
- Each press of the upload button has its own ID. A retry of one press gets that press's own answer. A new press for a finished sheet counts the guests it finds as updated, and tries every row that was never saved, also one that failed for good, because staff may have put right on the Job Card what refused it.

Each row is atomic. A later Visa, Passport, PNR, Vendor, Ticket, or metric-scheduling failure rolls back that row instead of leaving partial dependent data.

![Passenger import operation](../diagrams/passenger-import-operation.svg)

Editable sources: [Mermaid](../diagrams/passenger-import-operation.mmd) and [Excalidraw scene](../diagrams/passenger-import-operation.excalidraw).

### Which sheets an import reads

An import needs only a way to tell a person's name: surname and given names, first and last name, or
one full name. Every other column is optional. `src/lib/portal/sheetFields.ts` lists the headings each
field is known by, `src/lib/portal/sheetReading.ts` finds the tab, the heading row and the columns,
and `src/lib/portal/spreadsheetImports.ts` reads the rows. None of them knows the window, which shows
what they return (`reading`) and hands back what staff choose (`reread`).

- **Tab.** One tab has the list: the one with the usual name, else the one with the CRM's own
  headings, else the fullest. The window names every other tab with its row count, and staff can add
  one. A hidden tab, or one named for people who are not going ("Late Dropouts", "Cancelled"), is
  never read by itself. Ticketing sheets with a WILLING TO GO column, flight sheets, and a traveller
  master whose tabs all have a Dealer Name are read from all such tabs together. A name that was already read from another tab is skipped, unless the
  passport number or birth date differs.
- **Headings.** They can stand under title rows, on two rows, or in merged cells, in any case and
  punctuation, and with one typing slip. A sheet with the CRM's own headings is read as it always was.
- **Questions.** "Name" alone can be a person or a dealer, two columns can fit one field, and dates
  such as 03/25/1988 put the month first. The window asks, and nothing is uploaded before the answer.
  Staff can change any column. What they choose counts for that upload only.
- **Whose value.** Brackets that name somebody else or an old value, such as "Email (Manager)", are
  never read as the guest's own. "Issue Date" and "Expiry Date" are the passport's beside its number;
  elsewhere in a sheet with a visa or another document the window asks. An email that several guests
  share is saved for none of them. Hidden rows are read and named.
- **Left out.** The window lists unused columns with a sample, and cells it does not understand, such
  as an unknown gender or visa word, with their row or count. A text such as
  "TBA" or "Applied 12/12/2026" is no passport number (`canBePassportNumber`): it is saved as written,
  matches nobody and makes no key, so two people with "TBA" are two people. A later sheet replaces it
  with the real number, and never the other way round. "NA" and a dash there are a blank cell.
- **Words.** Meal words are read in one place (`normalizeFoodPreference`): "NV" is Non-Veg, and a word
  nobody knows is left out and named, never saved as Veg. Visa words outside the CRM's own are the
  lines of `VISA_WORDS`.
- **Not a person.** Totals, repeated headings, one text over a whole row and rows that say "Drop Out"
  are skipped with that reason.
- **One full name** stays whole. Nothing guesses the surname, and the window says to check it.
- **Email** comes only from a traveller master and only for a guest who has none, because guests sign
  in to the traveller app with it. **Place of issue** is saved with the passport details.

### Which guest a row changes

A row looks for its guest on the Job Card by passport number, then by import key, then by name. A
number is found whether it was saved with spaces or without. An import key that holds only the name
counts as the name. The name is the full name, or for a row without a number the surname and given
names in either order. A row that finds nobody adds a guest.

Two rows with one name are two people. Each saved guest goes to one row at most: the row that fits
their birth date and phone best, then the first. The other row adds a guest. Where only one row has the
name of the only guest with it, the row can bring that guest a new phone or a corrected birth date, but
when both differ it adds a guest. A row with another passport number than the guest's adds a guest too,
unless the birth date is the same: then it is the same guest with a new passport. Without a birth date on
both sides the phone tells, and without that staff are asked. The same words in any order are one name.

Import refuses four kinds of row, because the wrong guest could lose their passport details. A refused
row changes nobody and adds nobody. The preview and the reconciliation report both give the reason.

| Refused row | What to do |
| --- | --- |
| Neither its number nor its import key belongs to a guest, and two or more guests have its name: the same full name, or the same surname and given names in either order | Give the row the passport number saved for the right guest, or change the guest on the Job Card |
| No guest has its number, the guest it fits has their own saved number on another row of the sheet, and neither birth date nor phone shows that they are two people | Add the person to the Job Card with that number, then import again |
| It has the name of a guest with another passport number, and neither birth date nor phone tells | Change the number on that guest, or add the other person there, then import again |
| Its name is a longer or shorter form of a guest's name, and only the birth date or only the phone says that it is the same person | Give that guest the name on the Job Card, or add the other person there, then import again |

A Job Card can hold any number of guests. The action reads them a few hundred at a time
(`convex/crm/importGuests.ts`) and hands the pages to the preview, because one Convex function may make
about 4,000 reads.

When two staff upload one sheet at the same moment, a row that finds its own guest just added, with
nothing different, is counted as updated and says "Already there". Only a detail that really differs is
a conflict.

A guest saved without a surname is found again when the sheet adds it, with the same birth date and
phone, and the preview says so. Any other longer or shorter name for a guest without a surname is a
question when the birth date or phone agrees. Two names that both have a surname are two people, also
with one birth date and phone: they can be twins.

A row that finds its guest can also change their full name, surname or given names. If the guest's
passport was verified, the check then goes back to pending, even when the details stay as they are. The
preview and the report say that the name changed and that staff must check the passport again. A row
for a guest with no verified passport changes the name without a message.

The browser sends each 50-row request the passport numbers of the other requests, and the names, birth
dates and phones of those rows that share a name with a row in it. So these rules cover the whole sheet. The server hashes them on arrival and stores and logs none of them.

### Saved values and the sheet's

One rule holds for every field of a guest who is saved already (`convex/crm/importSavedValues.ts`). The
preview and the save both ask it:

- A cell that is blank, or says "NA", "N/A", "-" or "nil", changes nothing, in every column. A blank
  Travel Batch cell keeps the guest in their group: staff take somebody out by hand.
- An empty saved value is filled.
- A value the last upload wrote, and nobody touched since, follows the sheet. The preview shows the old
  and the new one.
- Any other value that differs stays. The preview shows the guest, the field, the saved value and the
  sheet's, with one choice for all guests (**Keep what is saved**, chosen already, or **Take the
  sheet's**) and the same choice for one guest. The report names what was kept and what was taken.
- A value that changed between the preview and the upload is kept and named, whatever was chosen. A
  request without a choice keeps every saved value.

`importedValues` on the guest holds a keyed fingerprint of each value the last upload wrote, and `importedAt`
on the passport details their `updatedAt`. Guests saved before December 2026 have neither, so for them
every difference stays and is shown. An email address that is saved never changes from a sheet, because
the guest signs in to the app with it.

A new guest gets the usual values for what the sheet does not say (Veg, Client, Company Paid, Twin, visa
required, passport `Pending`). The passport status becomes `Received` only with a passport number.

A traveller master puts a guest in the Travel Batch its Travel Batch, Group or Batch column names. A
group the Job Card does not have does not fail the guest: the guest is saved without one, and the window
names those groups with their number of guests. Nobody makes a group for the person uploading. A Job
Card numbers its groups itself (B01, B02), so once staff have made them the same sheet is uploaded again
and the person says in the window which group each name is. A sheet that says B01 needs no answer. In the other sheets an unknown Travel Batch still
fails its row.

### Work saved between the check and the upload

The preview gives each row a fingerprint of the saved values that the row can write (`check`), and
the upload brings them back. The server compares them in the transaction that saves the row
(`convex/crm/importLateUpload.ts`):

| Since the check, the guest was | The row |
| --- | --- |
| saved under another name, or the passport number for somebody else | refused, naming who has it now |
| added, with details the row would change | refused |
| given other passport details that the row would write | refused |
| deleted, or moved to another Job Card | refused |
| given another phone, room, group or other value, or had one emptied | saved, but that value stays |
| marked not travelling | saved, and the guest stays so |

The report and its download say what happened, the other rows go on, and the stored receipt names
nobody. Nothing is refused when the guest already has all of the row, when the same window uploads
again, or when an upload meets its own earlier rows: the guest remembers the check behind the last
upload. Without a finished check there is no upload. A website from before December 2026 sends no
fingerprints, so its late upload still overwrites.

### Guests whom staff removed

A sheet does not add a guest again whom staff deleted from the Job Card, because a deletion is a
decision and the sheet is older than it. The preview names them with the day, and the person uploading
can add one or all of them again (`convex/crm/importRemovedGuests.ts`). The receipts of earlier imports
tell: they name the guest each passport number was given to. A deletion erases the guest's details, so it
leaves no mark of its own. A guest whose row had no passport number is therefore not known again, and a
sheet adds them: the preview counts them under **Will be added**.

A guest who is cancelled stays cancelled, and the preview and the report say so.

A row that names its guest with the surname and the given names in the other order leaves the saved
order.

### Tickets on the passenger sheet

One PNR code is one PNR on a Job Card, also when a row gives it for both journeys. The row then makes
two tickets on it. The journeys are saved one after another, and each looks for the guest's group
ticket on its PNR:

- A ticket with the row's number is the same ticket. A row without a number means the ticket on that
  PNR whatever number staff typed in.
- A row with a number fills it in on a ticket that has none. When every ticket there has another
  number, the row makes a new ticket.
- A `Pending Issue` ticket becomes `Issued` and takes a seat. Any other status, the cabin class and
  the typed number stay, and the seat count does not change.

A brand-new PNR starts with a seat for each ticket the sheet makes on it, and an existing PNR's
Total Seats grows when a sheet brings in more issued tickets than it held before. Manual ticket
edits in the portal still refuse tickets past a PNR's Total Seats until staff raise it.

The passenger export joins a guest's PNRs, and their ticket numbers, into one cell with ` / ` between
them. An import reads such a cell as that many PNRs, ignoring empty pieces. The numbers go with the
PNRs in order when there are as many of each. Otherwise no saved ticket gets a number, and a new ticket
keeps the whole cell for staff to sort out.

### Export identity and states

Starting an export requires a UUID command ID. The current actor, kind, Job Card, and command identify one durable operation. A running operation owns a short lease; a failed operation or stale lease can be taken over with the same command. A takeover deletes the source chunks stored so far, in the same transaction, and reads every guest again. Those chunks may hold details read before a staff check was reset or a passport was deleted, so a retried sheet never prints them. A retry is refused past 500 chunks (50,000 guests); generate a new export once that one has expired.

The scheduled worker processes four source pages per invocation. Each page reads up to 100 Travellers, bounds ticket relations to 64 per Traveller, sorts the page, and writes a private source chunk with 256 KiB per-row and 4 MiB per-chunk limits. The operation persists the next cursor, page index, row count, Job Card code, and completion flag before another worker continues.

Finalization performs a bounded 16-way external merge and streams the selected Excel template to a temporary file. The representative 20,000-row fixture is measured against a 128 MiB worker RSS-growth budget. This preserves every layout and its stable ordering without collecting the full workbook in browser or action memory.

Export states are:

- `running`: source pages or finalization are in progress. The dialog may be closed; recent-operation state remains visible.
- `completed`: the final workbook is ready for its initiator while the artifact has not expired.
- `failed`: processing stopped. Retrying the same command starts reading from the first guest again.
- `expired`: the download and partial source artifacts are no longer available; generate a new export.

Completed workbooks expire after 15 minutes. The browser receives a same-origin `/api/portal/exports/[operationId]` route rather than a storage URL. That route requires a current session, reauthorizes initiator, kind, and Job Card access, disables caching, rejects redirects, and streams the private artifact. Completion and expiry schedule bounded, reference-safe cleanup for both final and partial storage objects.

![Passenger export operation](../diagrams/passenger-export-operation.svg)

Editable sources: [Mermaid](../diagrams/passenger-export-operation.mmd) and [Excalidraw scene](../diagrams/passenger-export-operation.excalidraw).

### Dates and passport validity on the sheets

Every date on the passenger-family sheets prints as `DD-MMM-YYYY` with an English month name,
such as `05-Jan-2031`. A stored value that is not a real calendar date prints as it is stored. Import
reads this format in any browser time zone. It still reads the `DD/MM/YYYY` of older exports, ISO
dates and Excel date cells, and a month name written any other way ("5 January 2031", "Jan 5, 2031").
A birth date with a two-figure year is never in the future: `12/06/67` is 1967 and `12/06/25` is 2025,
under every heading and in the passport upload (`src/lib/portal/birthDate.ts`). A year written in full
is kept, and so is the reading of every other date. A guest saved earlier as born in 2067 stays so
until the sheet comes again: the row finds them, and the preview says that it changes the date. Two such
guests with one name and no passport number are refused, as in the table above.
An Excel time cell on a flight sheet is the time the sheet shows, too.

The passport and visa sheets carry `PP Valid for Travel Yes /No`. The export decides it from two
stored dates, with the six-month rule (183 days) of `convex/crm/passportExpiry.ts`, when it writes the
workbook. The first matching row applies:

| Cell | When |
| --- | --- |
| Blank | The expiry date is missing or not a real calendar date |
| `No` | The passport expired before today (the calendar day in India), whatever the travel date |
| Blank | The travel date is missing or not a real calendar date |
| `No` | The passport expires less than 183 days after the travel date |
| Blank | The passport number is missing |
| `Yes` | The passport expires 183 days or more after the travel date |

The travel date is the start date of the guest's Travel Batch, then the Job Card's, then the
traveller's own Travel Date. The traveller's own date comes last because it is copied from the Job
Card when the traveller is added and does not follow when the trip moves. An export that finishes from
source chunks stored without a travel date leaves those rows blank, or `No` when the passport has
expired. Generate a new export to have them decided.

Import never stores this column. A row with a passport number is recorded as Received whether the
cell says `Yes`, `No` or nothing, and its validity is worked out again from the imported expiry date.

### Verified passports only

Each guest's passport carries a staff check: verified, not checked, or correction required
(`convex/crm/lib/passportCheckRules.ts`). An export of a sheet with passport columns stores one
choice on its operation, `verifiedPassportsOnly`:

- **On** (the default, also for a caller that says nothing): a guest whose passport is not verified
  keeps the row, and every cell that comes from the passport is blank: number, dates, place of
  issue, and the validity decided from them.
- **Off**: every guest's stored details are printed, checked or not.

The choice belongs to the operation, so a retry prints by the same choice, from the guests as they
are then. Naming the other choice for an existing command is refused. An operation stored before the
choice existed has no value and still prints every guest's details.

The check is read in the same query transaction as the encrypted details it covers. When a check
changes while an export runs, each row follows the check as it stood when that guest was read. A
verified-only file therefore holds only details that were verified at that moment. A check reset or
a passport deleted later in the same run does not take them out again: generate a new export.

The activity entry for a finished export ends with `verified passport details only` or
`including any unverified passport details`. It stays when the operation is cleaned up. The entry for
an exceptions sheet has no such ending.

`Place of Issue` is printed on the Traveller Master, rooming, passport and visa sheets when the
stored details hold it. Import does not read that column.

A verified-only sheet can be imported back. A blank passport cell changes nothing that is stored: not
the details, the scan, the staff check or the passport status. A guest left blank has no passport
number to be found by, so import finds them by the full name, or by surname and given names in either
order.

- When two guests on the Job Card have the same full name, or the same surname and given names in
  either order, a row without a passport number could mean either. Import refuses the row with a
  reason and changes neither guest. Correct those two in the CRM.
- A guest stored by full name only comes back from these five sheets with the surname and given names
  the sheet made of it. That is a change of name, so the staff check goes back to pending. Record the
  parts before exporting.

### Who is on which sheet

Somebody who is not travelling (cancelled, or a last-minute drop; `isTravelling` in
`convex/crm/lib/travellerCounting.ts`) is left out of every sheet but one: passengers, rooming, passport,
visa, insurance and passport exceptions. The traveller list is our own full record. It keeps them, with
`Not travelling` in the column `Travelling`. Once they travel again they are in the next file.

Importing the traveller list back changes nobody's travelling. Only a row that adds a person uses the
column: somebody marked there and deleted since comes back as not travelling. So an old list neither
puts anybody on a trip nor takes anybody off it.

The flight sheet lists flights and no people. Bills and payment sheets are not changed by this.

### The rooming list

It goes by Travel Batch and then room by room, Room 2 before Room 10, with the people of a room together
and whoever has no room yet at the end of their batch. Other sheets keep the order the guests came in.

`ROOM` holds the room as the rooms view has it, `Room 1 (extra bed)` for a child on an extra bed, and
`REMARKS` only what the guest asked for. Import does not read `ROOM`. What a hotel writes in `REMARKS`
comes back as text for a person to read. A room in a sheet never moves anybody, and the room category
takes nobody out of a room they have; rooms change in the rooms view.

A kind of room nobody told the CRM is printed as `TWIN, not confirmed`. Imported back like that it stays a
guess; any other category in the cell is a choice.

### Counts before exporting

For the chosen Job Card, `countPassengerExportPassports` answers how many guests there are and how
many are verified, not checked, need a correction or have no passport; those four add up to the
total, the people the sheet will hold. `notTravelling` counts who dropped out: left out
of the sheet and of the other numbers, or, for the traveller list, in it and in them. It also counts
passports that are expired or expire less than six months after travel, which can fall in any of the
four. The rules are the exceptions sheet's own
(`convex/crm/passengerExportReadiness.ts`).

The counts need the same permission and Job Card access as the sheet being made. They read 100
guests at a time, with no ticket or visa reads, for up to 50 pages (5,000 guests); past that the
answer is marked incomplete. Only numbers are returned, never a passport value.

The export dialog asks for them once a Job Card is chosen. It never shows a count it does not have as 0:

| State | What the dialog shows |
| --- | --- |
| Loading | A `…` in place of each figure |
| Counted | Guests, Verified, Not checked, Correction required, No passport, and Expired or too close to travel |
| Incomplete | The same figures for the guests counted, and that the Job Card has more |
| Failed | That the counts are unavailable, no figures, and Try again |
| No guests | That the spreadsheet will list nobody |

The counts never hold up an export: Generate Spreadsheet works while they load and when they fail.
An answer for a Job Card that is no longer the chosen one is dropped.

### Names on the sheets

A guest's `SURNAME` and `GIVEN NAME` are the stored parts. A guest may have only a full name: the
traveller form asks for no more. The insurance and exceptions sheets then leave `SURNAME` blank and
print the whole name under `GIVEN NAME`, so an insurer never gets a surname that the CRM guessed. The
exceptions sheet lists the guest until a surname or given names are stored. Importing an insurance
sheet back unedited stores the whole name as the given names, which also takes the guest off that
list, so record the surname in the CRM first. The five older sheets still split the full name
themselves: the ticketing sheet takes the last word as the surname, the others the first.

### The insurance sheet

One row a guest, with no more than an insurer needs: `Sl.no.`, `SURNAME`, `GIVEN NAME`, `Sex`,
`Date of Birth`, `Nationality`, `Passport Number`, `Passport Expiry`, `Contact Number`,
`Travel Start Date`, `Travel End Date`, `Travel Batch`.

It carries the verified-only choice. `Sex` is the passport's, or the traveller's own when the
passport's is unknown or left out. The two travel dates come from one record: the guest's Travel
Batch when it has a start date, otherwise the Job Card. When only the traveller's own Travel Date is
known, or that record has no end date, `Travel End Date` is blank.

### The exceptions sheet

The staff work list, one row for each guest whose passport needs work and nobody else: `Sl.no.`,
`SURNAME`, `GIVEN NAME`, `Contact Number`, `Travel Batch`, `Passport Check`, `What Needs Doing`.
It has no verified-only choice, because it never prints a passport number, a birth date or any other
passport value.

`Passport Check` is `Verified`, `Not checked`, `Correction required` or `No passport` (no decision,
no scan and no details). `What Needs Doing` lists every reason that applies, separated by
semicolons:

| Reason | When |
| --- | --- |
| No passport scan | The CRM stores no scan and the details were not read from one in Google Drive, also for a passport verified without either |
| No passport details / Passport is missing: ... | None, or some, of the fields staff need before they can verify: number, nationality, date of birth, sex, issue date, expiry date, place of issue |
| Passport details can't be read | The stored details could not be decrypted |
| Surname and given names not recorded | Neither is stored, only a full name; a guest with one of the two is not listed for it, because a passport can leave one blank |
| Details not checked | A scan or details are stored and staff have not decided |
| Correction required: ... | Staff asked for a correction, with the reason they chose |
| Passport expired | It expired before today (the calendar day in India) |
| Passport expires less than six months after travel | Less than 183 days after the travel date |
| Travel date not known | No Travel Batch, Job Card or traveller date |
| Same passport number as ... | Another guest on this Job Card has the number, whatever its case and spacing; up to three are named |

When nobody needs work, the sheet says `No guest on this Job Card needs passport work.` The
operation's row count is the guests listed, not the guests read. The stored source chunks for this
kind hold the reasons and a hash of the number, never the number or a birth date. The shared numbers
are found once all chunks are merged, so this kind holds its short rows in memory; 20,000 of them are
measured against the same 128 MiB budget.

### Source ownership

The public Convex registration facade stays in `convex/crm/imports.ts`; focused owners implement each bounded responsibility:

- `convex/crm/importActions.ts` parses uploaded workbook bytes and prepares imports.
- `convex/crm/importWorkerPolicy.ts` defines import request, concurrency, and replay bounds.
- `convex/crm/passengerExportPolicy.ts` defines source-page, relation, row, chunk, merge, memory, and expiry bounds.
- `convex/crm/passengerExportWorker.ts` persists source progress and finalizes the workbook.
- `convex/crm/passengerExportWorkbook.ts` lays out the seven sheets and decides their cells.
- `convex/crm/passengerExportReadiness.ts` decides what a guest's passport still needs, for the exceptions sheet, the counts and the validity column.
- `convex/crm/passengerExportCounts.ts` counts a Job Card's passports for the export dialog.
- `src/app/api/portal/exports/[operationId]/route.ts` provides the private, reauthorized download boundary.
- `src/components/portal/workspace/modals/PortalWorkspaceSpreadsheetModals.tsx` presents durable operation progress and safe retry actions.
- `src/components/portal/workspace/modals/PassengerExportModal.tsx` is the export dialog; `usePassengerExportCounts.ts` beside it asks for the counts, and `passengerExportWords.ts` holds what the dialog says about the choice and the last run.
- `src/components/portal/workspace/PortalWorkspaceHeader.tsx` puts the ticketing exports in their list's More menu;
  the others are under **Sheets** on a trip (`src/components/portal/operations/panels/SheetsPanel.tsx`).

## Explanation

Bounded batches and an uncapped workbook are compatible. The workbook may contain any supported number of rows, while each browser request, Convex transaction, scheduled worker invocation, source chunk, external merge, and cleanup pass has a fixed ceiling. Durable receipts connect those bounded units so interruption does not restart completed work or turn partial work into false completion.

The import and export diagrams intentionally show separate pipelines. Import commits independent row transactions and aggregates their receipts. Export first persists an immutable private source manifest, then produces one workbook from a globally ordered external merge. Combining these would hide the different replay, failure, and cleanup rules.

Sensitive source values, passport payloads, storage IDs, actor emails, and deployment identifiers never belong in operation summaries, performance evidence, diagrams, or logs.

## How to operate

### Import a workbook

1. Open the relevant Job Card list and choose the correct import kind.
2. Select the Job Card before choosing the workbook.
3. Review parser errors, skipped rows, create/update preview, and room summary.
4. Start the import once. Keep the displayed operation identity; closing and reopening the dialog does not require a new operation.
5. Review the reconciliation result. Retry temporary failures with the same source. Correct terminal rows before importing corrected content.
6. Treat `partial` as an explicit reconciliation outcome, never as completed.

### Generate and download an export

1. Open the export from its list's **More** menu. The Passport list holds three: Export Passport, Export Insurance and Export Passport Exceptions. A line you may not use is not there.
2. Choose the Job Card and read the counts under it. When they are unavailable, choose Try again or go on without them.
3. Leave **Verified passports only** on for a file that goes to an airline, hotel, visa agent or insurer. A guest who is not verified stays in the sheet with blank passport cells. On a group's first day nobody is verified, and the dialog says that every passport cell will be blank: check the passports first, or go on for the names alone. Off, the dialog says that unverified details will be included, and for how many guests; when the counts are complete and nobody has any, it says that instead. The exceptions sheet prints no passport detail, so it has no such choice.
4. Choose Generate Spreadsheet once.
5. The dialog may be closed while the operation is `running`. Reopen it to read recent progress.
6. If the operation is stalled or `failed`, choose Retry Export; the existing command reads the guests again from the first. A run is retried only with the choice it was started with. With the other choice the button reads Generate Spreadsheet and starts a new run.
7. When the operation is `completed`, read which choice the file was made with, then choose Download Spreadsheet. Changing the choice does not change a finished file: Generate New makes another. Download promptly because the private artifact expires after 15 minutes.
8. If it is `expired`, generate a new export. There is no supported bypass to recover an expired storage object.

### Troubleshooting

| Visible state or symptom | Meaning | Safe next action |
| --- | --- | --- |
| Import `running` | One or more declared positions are not terminal | Wait; if progress stops, retry the same workbook and identity |
| Import `partial` | All positions are terminal but rows failed or remain | Review reconciliation; correct terminal rows and retry only retryable work |
| Same position, different content | The source changed under an existing receipt | Return to the corrected source; do not reuse the conflicting batch position |
| Export `running` | Bounded source or finalization work continues | Close or reopen the dialog; do not start duplicate commands |
| Export needs retry / `failed` | Lease expired or a worker stopped | Retry Export with the existing command and the same passport choice; it reads every guest again |
| Export has blank passport cells | Those guests were not verified when the export read them, and the file is verified-only | Export the exceptions sheet to see what each guest needs, verify them, then Generate New |
| Export counts unavailable | The Job Card's passports could not be counted | Try again, or generate the spreadsheet without the counts |
| Export `completed`, download denied | Session, initiator, permission, or Job Card scope no longer authorizes access | Reauthenticate and confirm current access; do not request a raw storage URL |
| Export `expired` | The 15-minute private artifact lifetime ended | Generate a new export |
| Repeated temporary failure | Dependency remains unavailable or rate-limited | Preserve the operation identity and escalate with privacy-safe status only |
| Terminal row failure | Source data or relation is invalid | Correct the workbook or linked record; retrying unchanged data will not repair it |

## Verification

Target-neutral source checks:

```bash
bun run convex:typecheck
bun run typecheck
bun run test -- convex/crm/importFacade.test.ts convex/crm/importCommit.test.ts convex/crm/passengerImportCommit.test.ts convex/crm/importWorkerPolicy.test.ts convex/crm/passengerExportOperations.test.ts convex/crm/passengerExportWorker.test.ts convex/crm/passengerExportWorkbook.test.ts convex/crm/passengerExportReadiness.test.ts convex/crm/passengerExportCounts.test.ts convex/crm/passengerKindPolicy.test.ts
bun run test:convex convex/crm/passengerExportSheets.convex.integration.ts convex/crm/passengerExportDriveScan.convex.integration.ts convex/crm/passengerExportValidity.convex.integration.ts src/lib/portal/passengerExportImportBack.convex.integration.ts
bun run test -- src/components/portal/workspace/modals/PortalSpreadsheetModals.mounted.test.jsx src/components/portal/workspace/modals/PassengerExportModal.mounted.test.jsx src/components/portal/workspace/passportListMenu.mounted.test.jsx src/components/portal/workspace/usePortalWorkspaceMutations.mounted.test.jsx 'src/app/api/portal/exports/[operationId]/route.test.ts'
```

These checks do not prove a deployed target. Authenticated performance, interruption/takeover, private download, expiry, and zero-residual cleanup evidence must run only against an explicitly identified dedicated non-production frontend and Convex deployment. Record target-bound evidence separately; never substitute local source results or hand-edited output.
