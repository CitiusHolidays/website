# Operations: deadlines, to-do list, trips and rooms

What a departing group still needs, and by when. Rules: `convex/crm/lib/tripSteps.ts`. Reads:
`convex/crm/tripSteps.ts`. Saved numbers: `convex/crm/tripCounts.ts`. Rooms: `convex/crm/rooms.ts`, with
the rules in `convex/crm/lib/roomPlan.ts`.

Passports have their own list: [Trip passports](TRIP_PASSPORTS.md). This page and that one are the whole
function list for the Operations screens.

## Which read feeds what

| On screen | Read | Notes |
| --- | --- | --- |
| To do | `crm/tripSteps:listToDo` | `items` need a person, `underWay` go on by themselves. One item per step and group |
| Trips, Calendar | `crm/tripSteps:listTrips` | The same steps for a range of start days; `withoutDates` adds trips without one |
| A trip: its steps | `crm/tripSteps:getTrip` | One entry per travel batch |
| A trip: more to mention | `crm/tripPassports:getDeparture` | Expiring passports, children without guardian or consent, more people than booked. Never in a list |
| Passports panel | `crm/tripPassports:getProgress`, `listFiles` | Numbers and folder; each file with its state and failure |
| Doubtful passport | `listWaiting`, then `openWaiting` on a press | Beside it the picture: `crm/tripPassportActions:getPicture` |
| Compare | `crm/travellers:listPage` with `passportCheckStatus: "pending"` and `passportPicture: "there"`, then `crm/passportCheck:openPassportCheck` | |
| Rooms | `crm/rooms:getTripRooms` | Rooms, who waits and why, the last automatic changes |
| Hotels | `crm/ops:listHotels` | The room count, with extra beds, is `crm/travellers:getRoomCountSummary` |
| Visas | `crm/visa:list` | `crm/visa:setMany` sets one status for up to 50 people |
| Tour manager | `crm/ops:listTourManagers` | |
| People, over all trips | `crm/travellers:listPage` with `jobCardIds` | The people of these trips as one list, trip after trip. The total comes from the saved numbers of `listTrips`, before any person is read |
| Change many people | `crm/travellers:updateMany` | One value for up to 25 people a call. The screen sends part after part and says how many are done, also when it stops |
| Person, Children | `crm/travellers:getListRow`, `listGuardianOptions` | |

Never work out a count, a state or a due date a second time in a screen. The steps, the passport numbers and
the rooms all count people in one way.

## What can be undone

One rule for every way back (`crm/lib/changeMarks.ts`): it takes back only what still has the mark of its own
press. Every write of a traveller's group, room, kind of room, food, guest type, who pays, hub, welcome call, visa
and "travelling" leaves a mark with the id of the press and what was there before, a sheet's too. So what somebody
chose since stays, also the same value again, or there and back, and the screen names them. A press can be taken
back again after a later one was taken back. Three marks are kept for each value, in `travellers.lastChanges`, which
never leaves the server; a screen gets `changedBy`, field by field the id of the press that can still go back.
Automatic rooms leave a mark as "automatic". A count, a text that follows and `updatedAt` leave none. A row from
before the marks has no way back.

| Action | Undo | Not possible when |
| --- | --- | --- |
| A passport settled by a person | `crm/tripPassports:undo` | Somebody changed or checked the details since, or the person is on another trip. Who has other work on them stays on the trip, without the passport |
| A passport read by itself | No Undo on a screen. Staff press Compare, then Needs a correction and Send back, or Delete the passport on the person. `crm/tripPassports:undo` takes it back too, but no screen calls it for these | |
| Not a passport | `crm/tripPassports:undo`, which then waits again | Ten minutes are over: the picture is deleted. Or a colleague settled it since |
| Move somebody to a room, or out of the rooms | `crm/rooms:undoMove` with the answer of `moveToRoom` | The room, its kind or their group was changed or confirmed since, or the old room is full |
| The kind of a room | `crm/rooms:undoRoomKind` with the answer of `setRoomKind` | The room or its people changed since. Whose own kind was chosen since keeps it |
| One automatic change of rooms | `crm/rooms:undoRun`, when the run has `canUndo` | It moved more than 300 people and is not the first filling. Whom staff moved, confirmed or put in another group since stays, and so does who cannot go back |
| The first filling | `crm/rooms:undoRun` with `firstFilling.id`, whatever ran later, switched on or off | The trip was filled again after it was taken back |
| Not travelling | `crm/rooms:setTravelling` with `undoes`, the press | Somebody said so again since; the old room may be taken |
| A change for many people: group, kind of room, food, guest type, who pays, hub, welcome call, visa | `crm/putBack:putBack` with the press | It was changed since, or a week ago. A visa gets the days of its steps back. Who changed group gave up the room, and it does not come back |
| Leave a person to automatic rooms, confirm a room | Move them, or `letAutomatic` | |
| Compare a passport, hotel, tour manager, any form | No undo: make the other change | |
| Delete anything | No undo | |

## The steps

| Step | Days before departure | Needs a person | Goes on by itself |
| --- | --- | --- | --- |
| `dates` | none | `dates_to_add` | |
| `people` | none | `sheet_stopped` | `sheet_coming_in` |
| `passports` | 30 | `passports_to_add`, `passport_pictures_to_add`, `passports_doubtful`, `passport_files_failed` | `passports_being_read` |
| `compare` | 28 | `passports_to_compare`, `passports_to_correct`, `passports_expiring` | |
| `visas` | 14 | `visas_to_ask`, `visas_refused`, `visas_not_back` | `visas_asked` |
| `tickets` | 14 | `people_without_ticket`, for who may issue tickets | `waiting_for_ticketing`, for everybody else |
| `rooms` | 10 | `people_without_room` or `rooms_to_fill`, `people_in_room_to_look_at`, `hotel_to_add` | |
| `tourManager` | 7 | `tour_manager_to_choose` | |

- Dates are office dates in India. A step due today has `daysLate` 0; a negative number is days left.
- `state` is `needs_person`, `under_way`, `later` or `done`. `later` means due in more than 14 days with
  nothing waiting for a person yet, or waiting for an earlier step.
- `canSetDates` says whether Operations offers the trip's dates: to Admin, Directors, the Operations Head and
  the Operations person named on the Job Card. `jobCards.update` also takes them from the Job Card's helpers and
  its Contracting person, who change them on the Job Card's own page.
- Without a start date the only step is `dates`. The same when the Job Card's own dates were cleared because
  the trip is postponed: the old dates of its travel batches do not count, and `isPostponed` is true.
- A trip where nobody needs a visa has no `visas` step.
- A visa on arrival counts as done. `Not Required`, shown as "No visa needed", is not counted at all.
- Cancelled people and last-minute drops are not counted.
- A passport counts as added when its number or a picture is on record (`crm/lib/passportThere.ts`). A number
  counts when it can be one: 5 to 15 letters and digits without spaces and dashes, one of them a digit. A
  cell with a word for "not yet" is none, also with a date beside it. "N/A" or "applied 12-12-2026" is kept as it was written. A birth date, a name or a nationality alone is kept, and the passport is still asked for. The counts, To do, the
  lists, their filters and the trip all ask `travellerPassportCheck`. `rebuildAll` puts older rows right.
- A trip in series has its steps per travel batch, by the dates of the batch. People without a batch
  are a group of their own. A closed trip, and a group that has left, is not in the to-do list.
- A number typed or imported without a picture of the passport counts as added, and the picture is asked for:
  `passport_pictures_to_add`. `passports_to_compare` means that a picture is there. Staff can still compare
  one by hand. `crm/travellers:listPage` takes `passportPicture: "there" | "missing"` for the two lists.
- `people_without_room` is everybody without a room, the same number as `waiting` of the rooms page.
- `people` is there only while a sheet is not wholly in (`crm/openImports`): `done` of `total` people of the
  sheet. It goes when the rest is in, or when staff say the sheet is finished as it is. It shows once per
  trip, on the group that leaves next.
- `emptyGroup`: nobody is in this travel batch, and its people are plainly elsewhere on the trip: somebody has
  no batch yet, or the trip has as many people as the Job Card says. It has no steps and is never late. A
  batch whose own people have yet to come is asked for as before. `trip` has the numbers of the whole trip,
  `{ confirmedPax, travellers }`, so "608 people, but the Job Card says 100" can stay beside any group; it is null
  for a reader who sees one group.
- To do does not count on any email. The daily reminders (`jobs.run_workflow_nudges`) can be switched off, and
  are off on live. So To do itself says who has no ticket 14 days before departure, which visas were asked for
  and are not back by then (`visas_not_back`), and which passports have ended or are ending soon, for everybody on the trip.
  A trip whose query says "Not required" for ticketing has no `tickets` step.
- A missing ticket is work only for who has `manage:ticketing`. Everybody else who may see it reads the same
  number under way, `waiting_for_ticketing`, from 28 days before departure, with `daysLate`: "Waiting for
  Ticketing: 12 people have no ticket yet, 9 days late". It is in `underWay` of `listToDo`, never in `items`, and
  the step is not `done`, so a trip is not ready while a ticket is missing.

## Functions

Every function takes `today`, the office date `YYYY-MM-DD`. Send a new one when the day changes. The
answers are live: what one person finishes goes away on every open screen.

`crm/tripSteps:listToDo({ today })` answers `{ items, underWay, counting, more }`. Each item is one step of one
departing group, the latest first: the group's fields and the step's fields together.

`crm/tripSteps:listTrips({ from, to, today, withoutDates? })` answers `{ trips, more }`: the groups that
start in the range (400 days at most), soonest first, each with `steps`. For the list and the calendar.

`crm/tripSteps:getTrip({ jobCardId, today })` answers the groups of one trip, or `null` where the reader
may not see the trip.

Fields of a group: `jobCardId`, `jobCode`, `clientName`, `destination`, `operationsOwnerName`, `status`,
`startDate`, `endDate`, `daysToGo`, `confirmedPax`, `travellers`, `travelBatchId` (null without a batch),
`batchCode`, `batchReference`, `emptyGroup`, `trip`, `extraBeds` (children on an extra bed: show it before the list goes to the
hotel), `isMine` (the reader is its Operations owner), `isPostponed`, `tourManagerName`, `childrenToSettle` (children
without a guardian on the trip or without consent), `visasOnArrival` (they count as done) and `passportsRunningOut` (`id`, `fullName` and `state` of at
most fifty people whose passport ends within six months of the way home, or cannot end when it says) with
`passportsRunningOutTotal` for all of them. `state` is `endingSoon`, `endsBeforeTripOver` (before the last day
of the trip), `ended` or `looksWrong`: before its issue
date, or more than twenty years ago (`lib/passportDates.ts`). The issue date is opened on the server and never
sent. These are empty for a reader who may not open passports. A passport
that outlasts the trip by six months is not opened here, so a later issue date shows only in an import and in
the passport check. `withoutPassport` and `withoutRoom` name the people when one or two are missing; for more, the
count says enough.

Fields of a step: `step`, `state`, `dueDate`, `daysLate`, `done`, `total`, `needs` and `underWay` (lists of
`{ code, count }`).

`more` is true when there were more than 500 open trips, or 400 in the range.

## Who may read them

`view:travellers`, on the trips and groups the reader sees today; everybody else is refused. The
`passports` and `compare` steps need the right to open a passport in the CRM, `visas` needs `view:visa`,
`tickets` needs `view:ticketing`, `tourManager` needs `view:tourManagers`. A tour manager gets their own groups.

## The saved numbers

`tripCounts` has one small row per departing group, so no list reads the travellers of a trip. A change
of a traveller moves the difference in the same transaction, through `insertWithE2eOwnership` and
`patchWithE2eOwnership`. A raw `ctx.db` write to a traveller calls `syncTravellerCounts` after it;
`tripCounts.test.ts` finds one that does not.

A trip from before these numbers existed has none until its recount. It then says `counting: true`, has no
steps, and is in `counting` of `listToDo` instead of `items`; `missing.counting` of `getProgress` says the
same. Show that it is still counting, never the zeros beside it, and call
`crm/tripSteps:countTrips({ jobCardIds })`, at most 50, which starts the count. The first change of a person
starts it too. At a release run `rebuildAll` right after the deploy, so nobody sees it. It writes its own two
tables, and on people `passportDetailsOnly` or `passportPictureMissing`, where the saved details hold no passport
or no picture of it, and a blank `passportCheckStatus`. For 608 travellers it took under half a second on a local
Convex. `crm/tripCounts:countBlankPassportChecks` with `{}` says before the release how many people have a blank
one, 1,000 people at a time: `withDetails`, and `withOnlyADate`. It changes nothing.

**After the recount the code from before cannot come back**: it does not know those marks, and Convex refuses its
deploy. From then on there is the branch for the way back; its `docs/WAY_BACK.md` says how and what is lost.

At release, and whenever the numbers are in doubt, run `crm/tripCounts:rebuildAll` with `{}`. It counts
every trip again, one per transaction, and logs how many it repaired. A trip of over 1,000 people is named in the
log (`tooLarge`) and counted 250 people at a time beside it, one count at a time; the log says when it is done.
Numbers it had stay on show until then. `crm/tripCounts:checkTrip` says
whether one trip's numbers equal a recount, and changes nothing.

## Rooms that fill themselves

Off until an Admin switches on **Automatic rooms** (`operations.automatic_rooms`) under Live Feature
Controls. **A trip that already had people when it was switched on is not filled by itself.** It waits for a
person: `fillOffered` of the rooms page is true and To do says `rooms_to_fill`, once it has a hotel. The one
button is `fillNow`. Before it is pressed no change of people, hotel or limit puts anybody in a room; after it
the trip works like any other. Undoing that first filling takes everybody the CRM has placed out again, guests who came later too; whom staff
placed stays, and the button is there again. However it goes back on, by the switch, by Undo in Settings or when a timed switch
runs out, every trip is looked at once, so who came meanwhile gets a room. New trips
fill by themselves. Which trips wait is stored in `roomFillStarts` (`crm/roomFillStart.ts`). Switched off and on
again, a trip the CRM filled before goes on, and one that got its people meanwhile waits. While it is off, rooms already set stay, and
staff can still move people and undo a change.

A group gets its rooms once it has a hotel, a few seconds after the last change, until it leaves.

- Families first, and every pair in a room belongs together. A couple goes together before anybody else: the
  rooming list says they share, or they are guardians of one child, or they travel together ("Guests
  travelling with"), a man and a woman who both have a Double. Then each child with its guardian, then two
  men or two women who travel together.
- Where the records do not make one clear couple, such as one man with two women, or a grandmother who is a
  guardian beside two parents, staff decide: `companion_to_check`. So it is for a man and a woman who only
  travel together, and for somebody whose other half has another place.
- Then men with men and women with women, by the kind of room each person has. Strangers only get rooms
  that are full. A Single stays alone.
- Room sizes: Single 1, Twin and Double 2, Triple 3, Family Room 4. One child can be an extra bed in a
  Twin or Double of their own parent or guardian. It is written with the room, "Room 1 (extra bed)", so
  the Travellers list, the rooming list and the rooming sheet all say it. The room count has `extraBeds`.
- Somebody made from a passport has no recorded kind of room, and counts as Twin. `kindConfirmed` and
  `roomTypeConfirmed` are then false: show "Twin, not confirmed", as the rooming sheet prints it.
- A child is with a parent or guardian, or waits. Somebody whose age or gender is not recorded is never
  put with a stranger. People of one travel batch only.
- What staff set is never moved: a move or a confirmation in the rooms view, or a room typed on the
  traveller. Nobody is added to such a room. A kind of room, "Twin", is not a room.
- One rule holds for every write, `mayBeWith` in `crm/lib/roomPlan.ts`. Before rooms are saved, by a run, a
  move or an undo, each room somebody comes into is checked whole: typed, imported, placed by staff or
  automatic. Whoever is there automatically and may not be with the others comes out and waits.
- Staff may put any two people together. In the rooms view, the people already in the chosen room then count
  as staff's choice too. When nothing recorded joins them, a man and a woman, or a child and a grown-up who is
  not family, To do says `people_in_room_to_look_at` and the room has `toLookAt`, until `confirmRoom`.
  This does not depend on the switch. While automatic rooms are off, a change of a room or of somebody in one
  brings the question a few seconds later, and the CRM moves nobody.
- After a change, rooms that are right stay as they are. Somebody left alone in a shared room waits.
- Trips of up to 2,000 people are filled. A change of more than 300 people is saved in parts, a second or so
  apart, each of whole rooms; it is one change in `runs`, and cannot be undone in one press. One that
  stops half way goes on with the next change or press, as the same change. One filling at a time: a press while
  one runs is refused with "The rooms are being filled now.", and a change of a person waits for its end. `fillNow` answers `more: true` while parts are to come.
- The undo of a change of up to 300 people is one step. It looks at who is in each old room now, at its kind,
  its beds and who may share. A room takes back all of these people it had, or none, and who cannot go back
  stays and is named. The first filling of a trip that waited for its button is undone at any size: it only takes
  people out. Any other change of more than 300 people has no undo. `fillNow` says so first: it changes nothing
  and answers `movesWithoutUndo`, the number of people. Ask "This moves 717 people and cannot be undone in one
  press", and call it again with `agreedTo`, that number. When more people would move by then, it asks again. Whom
  staff kept out of the rooms goes along in `letGo`: nobody of them is let go before the yes.
- A way back of more than 300 people goes in parts too. It is done when `undoneAt` is set, with its last part. One
  that stopped on the way stays on offer, goes on where it stopped, and nothing new is filled or given before.
- Whoever changes group leaves the room there behind in the same write, given or typed. The name of a hotel stays.
- Above 2,000 nothing is filled: `tooManyPeople`, with the sentence to show in `notice`. Rooms are still shown
  and people moved by hand, up to 5,000 people.

The columns "Hotel" and "Hotel Allocation" of our sheets write the name of the hotel into that same text. It is no
room (`crm/lib/hotelText.ts`): a text that names a hotel of the trip, or that more people of one group share than
any room holds, which is four. It stays on the traveller, and the rooms, the counts, To do and the rooming list pass
it over. A room given to such a person takes its place, and it is back when the room is gone. "Room 12" is always a
room. The name of a hotel that is not on the trip yet, for up to four people, cannot be told from a room. The counts
know these texts from `tripRoomTexts`, kept with the saved numbers. `crm/hotelTexts:countHotelTexts` with `{}` says
how many people have one, in numbers only, five trips at a time; it reads nothing new and changes nothing.

What staff set is theirs for the import too (`crm/staffValues.ts`): a room and its kind after a move, a
confirmation or `setRoomKind`, a value from `updateMany` or the traveller form, a visa step. No sheet takes it
over, also not when staff set the very word the last sheet had. The upload shows the difference, and the person
uploading can choose the sheet's. So is every value of a guest typed in by
hand, less the fields the form only fills in, which it names in `notAsked` of `crm/travellers:create`. A room the CRM gives by itself leaves the kind of room to the sheet.

The room is stored in `roomingListEntries` and written on the traveller as `hotelAllocation`, where lists,
the search and the exports read it.

`crm/rooms:getTripRooms({ jobCardId })` answers `null` where the reader may not see the trip, or:

- `fillOffered`, whether to show the button for the first filling to this reader.
- `automatic`, whether the switch is on, `tooManyPeople`, and `notice`: a sentence to show in place of the rooms, or
  null.
- `groups`: `travelBatchId`, `batchCode`, `hasHotel`, `extraBeds`, `rooms` and `waiting`. A room has `room`,
  `kind`, `kindConfirmed`, `beds`, `setByStaff`, `toLookAt` and `people` (`id`, `fullName`, `gender`, `isMinor`, `roomType`,
  `roomTypeConfirmed`, `extraBed`, `placedBy`). Somebody who waits has the same person fields and a `reason`.
- `firstFilling`: the press that began to fill this trip, while it can be taken back: `id`, `people` with a room
  from the CRM now, and `isHalfUndone` when its way back stopped. Else null.
- `runs`: the last ten automatic changes, newest first: `id`, `at`, `people`, `canUndo`, `undoneByName`.

Reasons: `age_not_recorded`, `gender_not_recorded`, `child_without_guardian`, `guardian_not_in_group`,
`guardian_set_by_staff`, `guardian_in_single_room`, `child_has_single_room`, `family_too_big_for_room`,
`room_type_for_child`, `companion_to_check`, `nobody_to_share_with`, `left_out_by_staff`, `no_hotel`,
`being_placed`, `waits_for_button`, `automatic_rooms_off`, `too_many_people`.

Changes need `manage:travellers` and the right to change that traveller, as in the traveller form:

| Function | Arguments | Answer |
| --- | --- | --- |
| `crm/rooms:moveToRoom` | `travellerId`, `to`: `{ kind: "room", room, seenPeople }`, `{ kind: "newRoom" }` or `{ kind: "noRoom" }`, `seenRoom?` (the room on the screen, "" for none) | `{ room, before, press }` |
| `crm/rooms:undoMove` | `travellerId`, `before` and `press` (exactly as `moveToRoom` answered them), `seenRoom` (the room it moved to, "" for none) | `{ room, note }` |
| `crm/rooms:setTravelling` | `travellerId`, `travelling`, `press?`; to take a press back, `undoes` | `{ travelling, changed }`: false when it was so already, or was changed since |
| `crm/rooms:confirmRoomTypes` | `jobCardId`, `people` (`id` and `roomType` as the screen showed them), `press?` | `{ people, travellerIds }`: the kinds nobody had recorded are right, for these people and kinds only, up to 500 a call |
| `crm/rooms:confirmRoom` | `jobCardId`, `room`, `seenPeople`, `travelBatchId?` | `{ people }` |
| `crm/rooms:setRoomKind` | `jobCardId`, `room`, `kind`, `seenPeople`, `travelBatchId?`: the room and everybody in it say this kind | `{ before, press }` |
| `crm/rooms:undoRoomKind` | `jobCardId`, `room`, `travelBatchId?`, `before` and `press` as answered, `seenKind`: the kind it was set to | `{ note }` |
| `crm/rooms:letAutomatic` | `travellerId`, `seenRoom`: give a person back to automatic rooms | `{ id }` |
| `crm/rooms:fillNow` | `jobCardId`, `letGo?`, `agreedTo?` | `{ changed, more, movesWithoutUndo }` |
| `crm/rooms:undoRun` | `runId` | `{ undone, kept, stayed, more }`: `more` while the rest follows; `kept` were not put back; `stayed` names those of them who could not go back |

Somebody who is not travelling is left out of every count, step and room. The record, tickets and visa
stay, and the traveller app closes for them, as for every cancelled traveller. Undone after the rooms
changed, they get a room like a late traveller.

A refusal is a sentence for the reader, such as "Room 2 is full". An undo is refused when the room has
people in it by now who may not share with this one.

`seenPeople` holds the ids of everybody the screen showed in that room, `[]` for an empty one. When others are
in it by now, nothing is saved, and the sentence says who is. `note` of an undo is null, or a sentence to
show: somebody changed the others in the room since, so the others in it stay. Every automatic change is one line in
the activity log by "Automatic rooms". People of an undone change count as set by staff afterwards.
