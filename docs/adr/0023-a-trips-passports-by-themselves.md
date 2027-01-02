# ADR 0023: A trip's passports, by themselves

- Status: Proposed (owner request, 31 December 2026); behind the Live Feature Control
  `files.trip_passports` ("Trip passports"), which is off until an Admin turns it on
- Scope: the Convex modules `crm/tripPassport*`, `crm/lib/{passportDecision,googleDriveFiles,passportFileType,heicToJpeg,steadyWrites}`,
  and where they touch Job Cards, travellers, the staff check, retention and the Google Drive jobs
- Changes: parts of [ADR 0021](0021-passport-name-scan-from-google-drive.md) and
  [ADR 0022](0022-passport-details-from-the-scan-and-a-staff-check.md), listed below. The rest of
  both stands, and the Passport Name Scan window keeps working.

## Context

Staff shared a Drive folder, pasted its link, started a scan, and then confirmed every row by hand.
On a trip of 300 that is 300 confirmations of names that a machine had read correctly from lines made
for machines. The owner asked for the passports to go from the folder to the traveller list by
themselves, and for people to see only the ones that need a person.

## What the owner's words change

| Until now | From now on, with the switch on |
| --- | --- |
| Nothing is applied until a person confirms it (ADR 0021) | A clear passport applies itself. Anything else waits for a person |
| A scan never creates a traveller (ADR 0021) | A clear passport that belongs to nobody on the list creates one |
| Staff share and link a folder (ADR 0021) | The CRM makes one folder per Job Card and keeps its name right. Linking by hand still works for the scan window |
| The CRM stores no scan it read in Drive (ADR 0022) | The CRM keeps an encrypted copy, so the picture stands beside the details in every check |
| The window links to a scan in Drive (ADR 0022) | The server brings the picture. There is no link that depends on the reader's own Google account |

Not changed: a passport counts as **Not checked** until a person compared it with its picture, however
clear the reading was. Roles and permissions are the same. OCR text, machine-readable lines and the
file's own name are never stored.

## Decision

### One folder per Job Card

Every Job Card gets the folder "CODE client name", in the CRM's own Google account. The row that asks
for it is written with the Job Card, and a background job does the rest, so Drive never holds up a Job
Card. The folder's id is reserved with Google and stored before the folder is made. A repeat after a
lost reply uses that same id, Google answers that it exists, and there is one folder. A new client
name renames it. A folder in the bin is replaced.

When the CRM is connected to another Google account, trips that have not ended get a folder there.
The old one stays where it is, and counts again if that account comes back.

### One path for a file

A file is dropped in the browser or put into the folder in Drive. Both become one row that moves
through `fetching` or `saving`, then `reading`, then `done`, `waiting` or `failed`. One function moves
a file, and it moves the trip's and the drop's numbers in the same transaction.

- **Upload.** The browser sends the bytes to a Convex HTTP route, which encrypts them in memory before
  anything is stored. JPEG, PNG, PDF and HEIC, up to 10 MB each and 500 files a drop. The type is read
  from the bytes. A HEIC photo becomes a JPEG in the Convex Node action, before it goes to Drive. The
  file's own name is not sent. In Drive it is "Passport" until a traveller has it, then
  "SURNAME Given Names".
- **In the folder.** The 15 minute Google Drive job lists the folders of all trips that have not ended,
  a page at a time and 20 folders to a request, and looks further only into folders whose listing changed. A folder inside it is not read: its files
  are counted, one level deep, and the trip's owner is told once to move them up.
- **Reading.** Six lanes work through the files. A lane takes one file for at most ten minutes. When
  it dies, the file is due again. Each claim has a number, so a worker that comes back late writes
  nothing. A file that fails four times stops, and the next one goes on. Google being away or busy
  uses up no try.
- **Every step asks again** whether the switch is on and whether whoever dropped the file may still
  upload passports to this trip.
- **Busy records.** All files of a trip move the same numbers. A write that loses such a race wrote
  nothing, so the action sends it again (`withSteadyWrites`). When only the answer was lost, the write
  arrives twice; the second one finds the first and deletes nothing that is in use.

### One pure function decides

`decidePassport` in `crm/lib/passportDecision.ts` gets one reading and the trip's travellers, and
answers create, complete, same or wait. It runs in the transaction that writes, so two files read side
by side see each other.

A reading is clear when both machine-readable lines are whole, every check digit is right as printed,
number, nationality, birth and expiry date were read, the page does not contradict them, the name is
not cut short, and the century of birth is settled. Then, in this order:

1. The passport number is on the list: it is that traveller, if the name comes close. If not, it waits.
2. The very same name is on the list once, and nothing stored speaks against it: it completes them.
   Another birth date or number waits. So does a recorded gender, or a recorded child or adult, that the
   passport contradicts, here and where the number matched.
3. A name that only comes close waits, unless that traveller is surely somebody else: both number and
   birth date differ, and both come from a clear or checked passport.
4. Nobody comes close: a new traveller.

Applying fills empty fields and never replaces one. A trip with several Travel Batches needs the batch
from the drop. Without it, new travellers wait.

### A person settles the rest

A waiting passport shows its reason in plain words and its picture. Confirm, correct, pick another
traveller, not a passport, and undo are one call each. Settling one with the picture beside it is the
staff check: it is marked verified when the fields are complete and possible and nobody else has the
number. Otherwise it is saved as Not checked, with the reason. A file that is not a passport leaves the person
named on it on the trip; its copies and what was read go ten minutes later, so that a wrong click can be undone.

"This passport is not for this trip" deletes it at once: the CRM's copy, the file the CRM put into Drive,
what was read, and the traveller made from it unless staff worked on them. It needs the authority that
adds passports, and is logged. A file somebody put into the folder themselves is never deleted by it.

Undo gives back what was there before. It is refused once somebody changed or checked the details,
and it keeps a traveller on whom more hangs than the passport. The minor mark it set goes, unless staff
recorded a guardian or a parental consent since: then all three stay. When the birth date from before is an
adult's, all three go.

### Told once

A finished drop rings one bell for the person who dropped it and one for the trip's Operations owner,
if they may see passports. It holds numbers, no names, and sends no email. Files put into the folder
in Drive have no dropper, so only the owner hears of them.

### Deleted with the trip

The existing job and switch (`purge_passport_scans`) delete the rows, copies and details 90 days after
the trip, and queue the Drive files and then the folder for deletion. Deleting a passport, a traveller
or a Job Card does the same at once. Google lets the app delete only what its account owns. A file
that belongs to somebody else, and the folder around it, stay in Drive and are listed for an Admin in
Settings. A folder staff linked by hand is never deleted.

Before a file is deleted the CRM looks at it once more. Another passport in its place, or a file that lies
in another trip's folder now, stays and is taken in there. A folder goes into Drive's bin first and is looked
into again; if a passport arrived meanwhile, it comes back. Drive has no "delete only if unchanged", so a change
between that look and the delete, one request later, is not seen (a request is given up after 20 seconds).
The clean up after a trip looks at the dates and at its switch again before every step, and leaves a trip
alone for 14 days after somebody made it end earlier. Nothing that arrived in the last 14 days goes, nor the
passport of somebody who was changed or checked in that time, and the folder stays with it.

When a traveller, or only their passport, is deleted, the files that are on that traveller go along, and nothing
that waits. A waiting file stays however much it looks like theirs, for staff to settle: a father and his son
can have one name, a number may be typed on the wrong one of them, and whoever it belongs to may not be on the
list yet. Four things delete a waiting file: a press on that very file ("Not for this trip"), its ten minutes
as not a passport, the clean up 90 days after the trip, and the deletion of the whole trip. The delete question
says so when the trip has one that waits.

### One Google account, several servers

The test server and live use one Google account and one Google client. So each folder, file, temporary
copy and waiting deletion holds the address of the server that made it, and no server lists, renames or deletes
what another made, not even with a database copied from there. Rows from before the marks are live's.
What a server is done with and cannot claim is never forgotten: an Admin sees it in Settings, Integrations,
with the address that made it. So it is when live's own address changes: live then no longer knows its
passports of before, deletes none of them, and lists each once its trip is deleted. Only on live may an Admin
say that they deleted them by hand. On any other server the list says to leave them in Drive, and nothing else.

Taking a permission back at Google takes it from every server. So only live asks Google for that. Another
server forgets its own token and says so. One that cannot tell which it is asks nothing, changes nothing, and
tells the Admin. It goes by `VERCEL_ENV` and the two `OPERATIONAL_CONTROL_*` values
(`crm/lib/driveServer.ts`).

## Consequences

- The CRM holds an encrypted picture of each passport, where it held none for a scan.
- A clear reading can still be wrong: check digits do not cover every character, and nothing confirms
  the places of birth and issue. That is why it stays Not checked.
- A new traveller has fields that no passport tells: food, room, payment, guest type, visa. They hold
  what an import puts there and are named in `notRecordedFields`, so a screen can say "not recorded".
- `heic-decode` (ISC) and its `libheif-js` (LGPL-3.0) are new server dependencies.
- Several passports in one file are noticed and wait. They are not split.
- Deleting needs both the `maintain_google_drive` and the `purge_passport_scans` control on. So Trip
  passports cannot be switched on without them, and neither can be switched off while it is on. An undo
  or the end of a temporary change does not get around that (`crm/lib/controlsKeptTogether`).
- Google's real behaviour has not been seen yet: repeating a reserved id, `drive.file` on a folder the
  app made, and deleting a folder that holds other people's files. The code is made to wait or list,
  never to lose or double, if the answer differs.

The invariants and their tests are in
[`docs/passport-name-scan-invariants.md`](../passport-name-scan-invariants.md). What the screens call
is in [`docs/TRIP_PASSPORTS.md`](../TRIP_PASSPORTS.md).
