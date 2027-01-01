# Trip passports: what the screens call

The server side of [ADR 0023](adr/0023-a-trips-passports-by-themselves.md): from Job Card to traveller
list. This page is for whoever builds or changes a screen on it. The code of record for every shape is
`convex/crm/tripPassportContracts.ts`.

Everything here is behind the Live Feature Control `files.trip_passports`. While it is off, `isOn` is
false in `getProgress`, dropping and trying again are refused, and work already under way stops
cleanly and goes on once it is on again. It needs `jobs.purge_passport_scans` and
`jobs.maintain_google_drive`, which delete the passports again: it cannot be switched on without them,
and neither can be switched off while it is on. The refusal is a sentence for the Admin. Reading, settling, undoing and pictures keep working.

"Reads" below means the authority to read passports on that Job Card. "Works" means the authority to
upload them. Anyone else gets `FORBIDDEN`. Any other `ConvexError` is a sentence for the person.

## Dropping files

1. `crm/tripPassports:startDrop` (mutation, works)
   `{ jobCardId, clientDropId, fileCount, travelBatchId? }` gives `{ dropId }`.
   Make `clientDropId` once per drop (`crypto.randomUUID()`) and send the same one with a repeat. At
   most 500 files. Ask for the Travel Batch when the trip has several: without it, new travellers wait.
2. For each file, `POST <convex site URL>/portal/trip-passports`
   with `Authorization: Bearer <Convex token>`, `X-Drop-Id: <dropId>` and the file's bytes as the body.
   Never send the file's name. Send about 4 at a time.

   | Answer | Body | What to do |
   | --- | --- | --- |
   | 200 | `{ fileId, already }` | Done. `already`: this trip has the very same file |
   | 401 | `{ error, message }` | Get a new token and send it again |
   | 403, 409, 413, 415 | `{ error, message }` | Show `message` at that file. 413: over 10 MB. 415: not a JPEG, PNG, HEIC or PDF |
   | 503, or no answer | `{ error, message }` | Send it again, after a pause that grows. Repeating is always safe |

3. `crm/tripPassports:endDrop` (mutation, works) `{ dropId }` gives `null`. Call it once every file was
   answered. The bell rings when the last one is settled. A browser that goes away is covered: the
   drop closes by itself after a while.

On a trip that ended more than 90 days ago, say so before the drop: "This trip ended on 12 February 2026.
Passports are deleted 90 days after a trip, so what you add now is deleted after 14 days." (`TooOldToKeep` in `PassportsPanel.tsx`.) A drop is not
refused, because somebody may still need one.

`src/components/portal/workspace/operations/sendPassportPicture.ts` shows the same kind of upload for
one traveller.

## Watching

- `crm/tripPassports:getProgress` (query, reads) `{ jobCardId }` gives
  `{ jobCardId, dropped, processing, read, made, completed, alreadyThere, waiting, failed, notPassports, folder, filesInside, isOn, missing }`.
  `filesInside` counts files in a folder inside the trip's folder. They are not read: show "3 files are in a
  folder inside this one, move them up". The trip's owner gets one bell for it.
  `folder` is `"ready"`, `"waiting"` (Drive has yet to make it), `"gone"` or `null`. `missing` is
  `{ travellers, passports, pictures, visas, rooms, tourManager }` (`pictures`: a number without a picture), counted by the rules of the to-do list
  ([Operations](OPERATIONS_TRIP_STEPS.md)).
  `dropped = processing + read + failed`, and
  `read = made + completed + alreadyThere + waiting + notPassports`.
- `crm/tripPassports:getAvailability` (query, `view:visa`) `{}` gives `{ isConnected, isOn }`: whether passports can be
  dropped at all.
- `crm/tripPassports:listProgress` (query) `{ jobCardIds }`, at most 50, gives an array of the same
  without `folder`, `filesInside` and `isOn`. Trips the caller may not read are left out.
- `crm/tripPassports:listFiles` (query, reads, paginated) `{ jobCardId, dropId?, paginationOpts }`,
  newest first. Each file: `{ id, dropId, addedAt, droppedByName, mimeType, size, status, outcome, isAutomatic, failure, traveller, revision }`.
  - `status`: `fetching` (in the folder, not in the CRM yet), `saving`, `reading`, `done`, `waiting`,
    `failed`, `dismissed`.
  - `outcome` of a done file: `created`, `completed`, `same_passport`, `same_file`.
  - `failure`: `{ code, words }` or `null`. `traveller`: `{ id, fullName }` or `null`.
    `droppedByName` is blank for a file put into the folder in Drive.
- `crm/tripPassports:getDeparture` (query, reads) `{ jobCardId, today }` with today as `YYYY-MM-DD`
  gives `{ confirmedPax, travellers, travellersOverConfirmed, passportsMissing, passportsNotChecked, passportsWithoutPicture, passportsExpired, passportsExpiringSoon, visasMissing, roomsMissing, tourManagerMissing, minorsWithoutConsent, minorsWithoutGuardian, notRecorded, isPartial }`.
  It counts the travellers of one trip, so use it on that trip's page and never in a list.

## The ones that need a person

- `crm/tripPassports:listWaiting` (query, reads) `{ jobCardId }` gives `{ hasMore, passports }`, the
  oldest 100. Each: `{ id, addedAt, surname, givenNames, mimeType, reason: { code, words }, candidates: [{ id, fullName }], revision }`.
- `crm/tripPassports:openWaiting` (mutation, works) `{ fileId }` gives
  `{ id, fields, givenNames, surname, warnings, differingFields, candidates, travelBatches: [{ id, label }], reason, revision }`.
  This alone returns the passport's fields. Each call leaves an access record and counts on the
  passport download limit, so call it on a press, never by itself. It opens failed files too.
- `crm/tripPassportActions:settlePassport` (action, works)
  `{ fileId, revision, surname, givenNames, fields, target, replaceDiffering? }`.
  `target` is `{ kind: "existing", travellerId }` or `{ kind: "new", travelBatchId? }`. It gives one of:
  - `{ status: "saved", travellerId, notCheckedBecause, revision }`. `revision` is the one `undo` asks
    for. `notCheckedBecause: null` means that this was the staff check
    too. Otherwise a sentence, such as the fields still missing, and the passport is Not checked.
  - `{ status: "needs_answer", differs }`: the traveller has other values in these fields. Ask, then
    send the same call with `replaceDiffering: true`.
- `crm/tripPassports:markNotPassport` (mutation, works) `{ fileId, revision }` gives `{ revision }`, the
  one `undo` asks for, and is refused when somebody settled the passport since. Also for a file
  that is done: the traveller stays on the trip and loses the passport. What was
  read stays on the file, encrypted, for as long as the picture, and no list, sheet or search shows it. What
  was read, the CRM's copy and the file the CRM put into Drive go together ten minutes later, and until then
  `undo` brings all of it back, also why it had waited: `reason` says first that a decision was taken back. After that `undo` is refused with a sentence, and the file can be dropped again.
  `listFiles` says `canTakeBack` for as long.
- Deleting a traveller or their passport takes the files on that traveller. One that waits stays in
  `listWaiting`, whoever it looks like, until staff settle it or take it off.
- `crm/tripPassports:notForThisTrip` (mutation, works) `{ fileId, revision }` gives `{ travellerKept }`. For
  "This passport is not for this trip". **Ask once before calling it: it cannot be undone.** `revision` is the one
  on the screen; it is refused when somebody settled, checked or changed the passport since. It works in
  every state, also after an undo. The CRM's copy, the file the CRM put into Drive and everything read
  go at once, with further pictures of the same passport. A traveller made from it goes too.
  `travellerKept`: staff worked on them, so they stay without the passport. Somebody staff had listed is
  as before. A file somebody put into the folder themselves stays in Drive and counts under
  `notPassports`. Refused with a sentence for a passport that staff uploaded to the traveller, or when
  the traveller has another picture now or had other details before: delete it on the traveller.
- `crm/tripPassports:undo` (mutation, works) `{ fileId, revision }` gives `{ travellerKept }`. The passport then
  waits, with its picture. `travellerKept`: they stay on the list without it, because more hangs on them. Refused, with
  the reason, once somebody changed or checked the details, or the person is on another trip.
- `crm/tripPassports:tryAgain` (mutation, works) `{ fileId }` gives `null`. Reads a failed or waiting
  file again, now in the caller's name.

A call with an old `revision` is refused with "This passport changed while you were looking at it.
Open it again."

## Pictures

- `crm/tripPassportActions:getSmallPicture` (action, reads)
  `{ of }` as below. A JPEG of at most 240 pixels, made for that one answer and kept nowhere, for the wall
  of a trip's passports. Same permission and an access record each, with a limit of its own (240 a minute).
  A PDF answers `unreadable`: show the name.
- `crm/tripPassportActions:getPicture` (action, reads)
  `{ of: { kind: "file", fileId } }` or `{ of: { kind: "traveller", travellerId } }` gives
  `{ status: "picture", bytes, mimeType }`, or a `status` that says why there is none:
  `none`, `gone_from_drive`, `drive_off`, `drive_unavailable` (try again) or `unreadable`. JPEG, PNG
  or PDF, never HEIC. Each call leaves an access record and counts on the download limit.
- `POST <convex site URL>/portal/traveller-passport` with `X-Traveller-Id` in place of `X-Drop-Id`
  stores a picture for one traveller. The answers are as above, with `{ stored: true }`.
- `crm/tripPassportActions:readTravellerPicture` (action, works) `{ travellerId }` reads that picture
  for the window open on it, and saves nothing. It gives
  `{ status: "read", surname, givenNames, fields, warnings }`, or `{ status: "nothing_read" }` or
  `{ status: "drive_off" }`.

The **Check passport** window uses all three (`PassportCheckScanPane.tsx`).

## Settings, exact Admin only

- `crm/googleDriveConnection:getConnectionStatus` now has `leftoverPassports`: accounts with the files the
  CRM could not delete in Drive. With `madeBy` another server made them, by its address or `"live"`: they may
  be in use there. `leaveThem` is set everywhere but on live: show that sentence alone, without the links and the
  button. `clearDeletedByHand` refuses those with the same sentence.
- `crm/googleDriveConnectionActions:disconnect` (action) gives `{ revoked, letGo? }` and `retryRevocations`
  gives `{ attempted, revoked, letGo? }`. `letGo`: this is not the live server, so it forgot its own token and
  asked Google nothing. Show "This server has let go of Google Drive. Other servers keep their access."
- `crm/tripPassportCleanup:clearDeletedByHand` (mutation) `{ accountEmail, driveFileIds }`, with the ids it was shown, clears that list once the
  Admin deleted them in Drive.

## On the traveller

`travellers.notRecordedFields` names the fields nobody has told the CRM yet, out of `foodPreference`,
`guestType`, `paymentType`, `roomType` and `visaRequired`. A traveller made from a passport has all
five; editing one or importing it takes it off the list. Show "Not recorded" in place of the value
the row holds. No reminder or email treats such a value as a fact: a visa nobody asked for reminds nobody
(`isVisaMissing`), and the traveller details in an email leave it out.

People the CRM added from a passport by itself are left out of the daily reminders about missing tickets and
expiring passports until a staff member changed or checked them (`travellers.passportReadByItself`,
`crm/lib/untouchedByStaff.ts`). The same holds for an expiry date it read by itself on somebody staff had
added. Nothing here counts on those reminders, which can be switched off and are off on live: To do says of
everybody who has no ticket 14 days before departure (`people_without_ticket`), and whose passport expires too
soon (`passports_expiring`).

## What can go now that no screen uses the old scan window

The window and its button are gone from the portal. Still there:


- Backend: `crm/passportNameScans` except the temporary Doc records, `crm/passportNameScanActions`,
  `crm/passportScanRowDetails` with its calls in the retention and traveller modules,
  `crm/lib/passportNameMatching` except what `passportDecision` and `tripPassportWrites` import, and
  `crm/lib/driveFolderLink`.
- The control `jobs.purge_passport_name_scans` with `crm/passportNameScanRetention`, but only after it
  has deleted the last scan, 90 days after the last trip that has one.
- Tables, in a later release, once empty: `passportNameScanRuns`, `passportNameScanResults`,
  `passportNameScanApplications` and `passportNameScanFolderBindings`.

These stay: `passportNameScanTempDocs` and its cleanup, `passportDetailsExtraction`,
`passportNameExtraction`, `googleDriveApi` and the connection. Both paths read through them.
