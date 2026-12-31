# Retiring the first Sacred Bharat leaderboard

The first tracker listed everyone who had not opted out, and used the account's name when a person
had chosen none. Since the passport rules (2026-12-31) a row is listed only when `joinedAt` is set,
which happens only in `sacredBharat.joinLeaderboard`. The old rows are already hidden without any
migration. This run removes the account names they still hold.

## What it does

`sacredBharatLeaderboardRetirement:retireOldLeaderboard` needs `MIGRATION_SECRET`. Each call takes a
page of up to 40 rows without `joinedAt`, replaces the name, and clears the passport link and the old
points. Whether the person had opted out stays as it was. The last page also empties the old `eligible` and `hidden` rankings in the mounted
`sacredBharatLeaderboardRanks` component, whose keys hold the same names. Visits, wishlists, passport
profiles and groups are not touched. Repeating it changes nothing.

It replaces `backfillSacredBharatLeaderboard`, `verifySacredBharatLeaderboard` and the
`sacredBharatLeaderboardRankMigration` module. Their rows in `dataMigrationRegistry` can stay.

## Order

1. Name the exact target. It has not been run anywhere, and Production needs the owner's yes.
2. Deploy the passport rules.
3. Call it with `cursor: null`, then with each returned cursor, until `isDone`.
4. Call it once more from `cursor: null`. `namesRemoved` must be 0 on every page.

## Going back to older code

Keep the widened schema. `joinedAt` (leaderboard rows), `removedAt` (visits) and `sacredSiteIds`
(trips) are optional, so older code runs with them. The older schema does not know them: once one row
holds such a field, a deploy of that schema is refused. So roll back the functions and leave
`convex/schema.ts` as it is.

Older functions also bring the older rules back: they list everyone who has not opted out, under the
account's name if none was chosen. No page shows that leaderboard. Do not roll back past the opt-in
rules once a page does.

## In a later release

Once that is done on every target, these can be dropped: the rows without `joinedAt` and with
`optedOut: false`, and the columns `passportSlug`, `completedTrailCount`, `levelSlug` and `levelTitle`, which nothing reads.
`userProfiles.sacredBharatLeaderboardOptOut` stays: it remembers that a person left. For an account
without a profile row, an empty row with `optedOut: true` does.
