# Sacred India passport: what the pages can use

What the pages in [PASSPORT_PAGES.md](PASSPORT_PAGES.md) are built on. Words are in [CONTEXT.md](CONTEXT.md), the
scoring decision in [ADR 0023](../adr/0023-sacred-india-passport-catalogue-and-points.md).

## Content (import it, no request needed)

| From `src/data/sacredBharat/` | Holds |
| --- | --- |
| `sites.ts` `SITES` | 182 places: `id`, `name`, `place`, `state`, `dedicatedTo`, `lat`, `lon`, `collections` |
| `siteDescriptions.ts` `SITE_DESCRIPTIONS` | A map: `SITE_DESCRIPTIONS.get(site.id)` is one or two sentences |
| `collections.ts` `COLLECTIONS` | 13 collections: `id`, `name`, `points`, `description`, best first |
| `circuits.ts` `CIRCUITS` | 21 journeys: `id`, `name`, `description`, `collection`, `siteIds` in order |
| `badges.ts` `BADGES` | 19 badges: `id`, `name`, `description` and the rule |
| `levels.ts` `LEVELS` | 6 levels: `id`, `name`, `minPoints` |

| From `src/lib/sacredBharat/` | Does |
| --- | --- |
| `scoring.ts` `scorePassport(ids)` | `points`, `placeCount`, `level`, `nextLevel`, every badge with `have`, `need` and `earned`, every collection with `visited` and `total` |
| `scoring.ts` `MAX_POINTS` | 16,360 |
| `catalogue.ts` `getSite`, `getCircuit`, `sitePoints` | One place, one circuit (old ids included), one place's points |
| `passportDraft.ts` `parseVisitDate(text, now)` | The date if it is a real past day, month or year, otherwise null |
| `chosenName.ts` `checkChosenName(text)` | The tidied name, or `too_long`, `too_short`, `contact_details` or `invalid_characters` |

Kailash Mansarovar is in Tibet, outside an outline of India. Map points are approximate.

## A guest (no sign-in)

`guestStorage.ts` keeps `{ visits: [{ templeId, visitedOn? }], wishlist: [{ itemType, itemId }] }` in
the browser: `readGuestDraft`, `writeGuestDraft` (send only the part that changed) and
`clearGuestDraft`. Points, badges and collections come from `scorePassport`. Nothing is sent.

After sign-in, call `mergeGuestProgressDraft` from `guestMergeClient.ts` with `clearDraft:
clearGuestDraft` and `merge: ` the mutation below. If it fails the draft stays and can be sent again.

## Signed in (`api.sacredBharat`)

The passport is `{ visitedTempleIds, visits, wishlist, score, templeCount, level, levelTitle, ... }`.
A visit is `{ templeId, visitedOn, isTripDate, note, source, visitedAt }`, where `source` is `self` or
`citius_booking` (a trip stamp). A date or note added to a stamp leaves it a stamp, which goes if the
trip is refunded. Marking the place with neither makes it the pilgrim's own visit. A note can hold a
line "Earlier date: ..." with a date an old visit had.

A planned item is `{ itemType: "temple" | "trail", itemId }`; a circuit's saved type is `trail`.

| Function | Takes | Gives |
| --- | --- | --- |
| `getMyProgress` (query) | | The passport, or null when signed out |
| `markTempleVisited` | `templeId`, `visitedOn?` (null clears it), `note?` (up to 500 characters) | The passport. Also edits a visit |
| `unmarkTempleVisited` | `templeId` | The passport |
| `readServerTime` | | The server's own time, for `until` below |
| `clearMyPassport` | `seen`, `until?` (after it, refused with `TOO_LATE`) | The passport. Removes at once every visit and plan the page had seen; a leaderboard name stays |
| `toggleWishlistItem` | `itemType`, `itemId`, `planned?` (say true or false to be safe to repeat) | The passport |
| `mergeGuestProgress` | `visits?`, `wishlist?` | The passport. Safe to repeat |
| `joinLeaderboard` | `name` | Their standing. Also changes the name |
| `leaveLeaderboard` | | null. Removed at once |
| `getMyLeaderboardRank` (query) | | `{ displayName, rank, score, templeCount, totalPlayers }`, null until they join; `rank` is null until they have a place |

The passport has a `version`: when the newest thing in it was saved, by the server's clock. Every
function that changes it takes two more things, so that a late or repeated call is safe:

- `change`: the page's own name for this change, up to 64 characters, the same each time it is sent.
- `seen`: `{ version, changes }`, the version the page had when somebody pressed, and the names of its
  own changes without an answer. A removal spares everything saved after that, and a date chosen after
  that stands. Only
  `clearMyPassport` insists on it.

A place can be visited and planned at once, so the page decides whether to grey out a planned place
that has been visited.

## Anyone

| Function | Takes | Gives |
| --- | --- | --- |
| `getLeaderboard` (query) | `limit?` (up to 100) | `[{ rank, displayName, score, templeCount, isCurrentUser }]` |
| `getLeaderboardWithMe` (query) | `limit?` | `{ entries, myRank }` for a signed-in visitor |
| `getPublicPassportBySlug` (query) | `slug` | `{ displayName, levelTitle, rank, score, slug, templeCount }`, or null. Only when its owner made it public with `upsertMyPassportProfile` |

Say beside the join button what is shown: the chosen name, points and number of places, never which
places. Say that leaving removes the entry at once.

## Errors to word for people

`UNAUTHORIZED`, `INVALID_TEMPLE`, `INVALID_VISIT_DATE`, `NOTE_TOO_LONG`, `INVALID_PLANNED_ITEM`,
`DRAFT_TOO_LARGE`, `INVALID_CHANGE`, `TOO_LATE`, and `{ code: "INVALID_NAME", problem }` with a problem from `checkChosenName`.

## Settings the owner has not confirmed

| Choice today | Change it in |
| --- | --- |
| Nobody is on the leaderboard until they join | `LEADERBOARD_POLICY` in `convex/lib/sacredBharatLeaderboardPolicy.ts` |
| Trips booked on the website stamp the buyer's passport after the trip ends | `stampsOfBooking` in `convex/lib/sacredBharatTripStampRules.ts` |

## Stamps from trips

A stamp is a visit with `source: "citius_booking"` and a link to what earned it: `citiusBookingId`
for a website booking, or `tripAccessId` for a trip that staff run (the traveller's own
`customerJourneyEntitlements` row, made when they claim their invite). The rules are in
`convex/lib/sacredBharatTripStampRules.ts`, and a stamp shows only while its trip still stands.

- Staff choose a trip's places on its Job Card, under Destination page (`crm/tripSacredPlaces.ts`).
  Whoever may choose the destination page may do it.
- Everybody who joined and travels (`isTravelling`) is stamped the day after the trip ends, by their
  own group's dates. No end date, no stamp.
- **The month is never saved.** A stamp only names its trip, and the month is read from the trip
  (`isTripDate`). So a date the pilgrim chose always stands, and the month goes when the trip does.
- **Taken off is taken off.** The place is remembered without its trip, and no change to a trip
  lights it again. Only the pilgrim can.
- The stamps are matched again when places or dates change, when somebody joins, loses access or no
  longer travels, and when a traveller, a Job Card or a booking changes. Every change to a traveller
  reaches them through `scheduleCrmMetricSync`. Matching twice changes nothing.
- A daily job at 00:45 India time lights trips that ended in the last seven days, and finds stamps
  of any age whose trip no longer stands. `jobs.stamp_finished_trips` in Operational Controls stops
  only that nightly run: the matching above goes on.
- When access ends the link goes, also from a stamp the pilgrim wrote on. Nothing is sent to anyone,
  and a stamp puts nobody on the leaderboard.
