# Jobs that run by themselves in Operations

Every job the Operations release adds or changes: what starts it, what it does, what stops it, and whether
it can write to anybody. The daily nudges (`jobs.run_workflow_nudges`) are not among them: they are switched
off on live by the owner, and nothing here turns them on or needs them.

**None of these jobs sends an email, a message or anything else to a traveller or a client.** Two of them
ring the bell of staff inside the CRM: a finished drop of passports, and files lying in a folder inside a
trip's folder.

## On the clock

No timetable is new. Two that were there do more. Times are India time.

| Job | How often | What it does now | Stopped by |
| --- | --- | --- | --- |
| `maintain google drive` | Every 15 minutes | As before: takes back Google access that was given up and deletes temporary copies. New: finds temporary copies whose answer was lost, deletes in Drive what the CRM is done with, and looks into the folders of trips that have not ended for new passports | **Google Drive cleanup** (`jobs.maintain_google_drive`) stops all of it. **Trip passports** (`files.trip_passports`), off, stops only the look into folders; deleting goes on |
| `purge passport scans after trips` | Daily at 00:45 | As before: passports of travellers 90 days after the trip, but nothing that arrived in the last 14 days, and nothing of a trip made to end earlier in the last 14. New: also passports that wait, their copies, and the trip's own Drive folder | **Passport scan retention** (`jobs.purge_passport_scans`), also between two steps of one trip |

Trip passports cannot be switched on without those two.

## Started by something somebody did

| Job | Starts when | What it does | Ends | Stopped by | Writes to anybody |
| --- | --- | --- | --- | --- | --- |
| Reading lanes (`tripPassportActions.runLane`, `tripPassportFlow.wake`) | A passport was dropped or found in a folder | Saves it to Drive, reads it, puts it on a traveller or leaves it for a person. Six files at a time | With the last file. A file is tried four times at most | Trip passports; or the person who dropped it losing their access | No |
| Bell of a drop (`tripPassportFlow.ringForDrop`) | The last file of a drop is settled | One bell to who dropped it and to the trip's Operations owner, if they may see passports. Numbers only, no names | Once per drop | CRM bell (`notifications.crm_bell`) | **Staff, bell only.** Never email |
| Bell about folders inside a folder | The 15 minute look finds files in a folder inside the trip's folder | One bell to the trip's Operations owner, who has to move them up | With that look. Another bell only after they were moved and new ones came | Trip passports; CRM bell | **Staff, bell only.** Never email |
| Folders (`tripPassportActions.tendFolders`, `tripPassportFolders.moveToAccount`) | A Job Card is made or renamed, or another Google account is connected | Makes or renames the trip's folder | When Drive did it; asks again after 1 minute up to an hour | Trip passports | No |
| Deleting (`tripPassportActions.cleanDrive`, `tripPassportCleanup.eraseTripStep`) | A passport, a traveller or a Job Card is deleted, or its 90 days are over | Deletes the files, the copies and the folder | When all is gone. After 20 tries it is listed for an Admin | Nothing: deleting never waits for a switch. What Drive refuses is tried again by the 15 minute job | No |
| Rooms (`roomFill.fillWhenQuiet`, `roomFill.fill`) | Something changed that matters to a room | Waits 5 seconds after the last change, a minute at most, then fills rooms, in parts for a large trip | When nothing is left to do | Automatic rooms (`operations.automatic_rooms`). Off, it only marks rooms to look at and moves nobody. The same goes for a trip that had people before the switch: it waits until staff press the button that fills its rooms | No |
| A look at every trip (`roomFill.fillOpenTrips`) | Automatic rooms is switched on | Looks at each trip once: one with people from before is marked to wait for its button, so nobody in it is moved | After the last trip | Automatic rooms | No |
| Undo in parts (`rooms.undoNextPart`) | Staff undo the first filling of a trip of more than 300 people | Takes the rest of the people out of the rooms the CRM gave them. It puts nobody anywhere | With the last part | Nothing | No |
| Counting (`tripCounts.countTrip`, `tripCounts.countPage`, `tripCounts.rebuildAll`) | A trip has no numbers yet; `rebuildAll` is run by hand at release | Counts the people of a trip, one of over 1,000 people 250 at a time | After the trip, or the last trip | Nothing. It changes its own two tables, and on travellers only what the CRM notes of their passport: `passportCheckStatus` where it is blank, `passportDetailsOnly` and `passportPictureMissing`. The code from before does not know the last two, so it cannot come back after it | No |
| Stopped sheet (`openImports.lookAgain`) | A sheet import starts or goes on | Marks the sheet as stopped once no part came for two minutes | When the sheet is in, has stopped or was finished as it is | Nothing. It changes only the import's own record | No |

What a job does to a traveller is on the record as automatic, with who dropped the passport.
