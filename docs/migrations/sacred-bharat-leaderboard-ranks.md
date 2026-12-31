# Retiring the first Sacred Bharat leaderboard

The first tracker listed everyone who had not opted out, and used the account's name when a person
had chosen none. Since the passport rules (2026-12-31) a row is listed only when `joinedAt` is set,
which happens only in `sacredBharat.joinLeaderboard`. The old rows are already hidden without any
migration. This run removes the account names they still hold.

## What it does

`sacredBharatLeaderboardRetirement:retireOldLeaderboard` needs `MIGRATION_SECRET`. Each call takes a
page of up to 40 rows without `joinedAt` and replaces the name, the passport link and the listing
flag. The last page also empties the old `eligible` and `hidden` rankings in the mounted
`sacredBharatLeaderboardRanks` component, whose keys hold the same names. Visits, wishlists, passport
profiles and groups are not touched. Repeating it changes nothing.

It replaces `backfillSacredBharatLeaderboard`, `verifySacredBharatLeaderboard` and the
`sacredBharatLeaderboardRankMigration` module. Their rows in `dataMigrationRegistry` can stay.

## Order

1. Name the exact target. It has not been run anywhere, and Production needs the owner's yes.
2. Deploy the passport rules.
3. Call it with `cursor: null`, then with each returned cursor, until `isDone`.
4. Call it once more from `cursor: null`. `namesRemoved` must be 0 on every page.

## In a later release

Once that is done on every target, these can be dropped: the rows without `joinedAt`, and the columns
`optedOut`, `passportSlug`, `completedTrailCount`, `levelSlug` and `levelTitle`, which nothing reads.
`userProfiles.sacredBharatLeaderboardOptOut` stays: it remembers that a person left.
