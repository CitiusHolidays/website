# Sacred Bharat

Sacred Bharat is the **Sacred India passport**: a pilgrim keeps the sacred places they have visited
and plan to visit, and it grows as they travel (owner's decision, 2026-12-30). It is an endorsed
Citius Holidays surface, separate from Citius Connect and from consented CRM lead capture.

It is played at `/sacred-bharat`, without signing in. [How the pages work](PASSPORT_PAGES.md) says
where everything is. The five-question quiz that stood there, Social Edition 001, is gone.

## Passport language

**Sacred Place**:
One temple, tirtha, hill or river place in the catalogue, with an id that never changes. Code and
saved rows call it a temple.
_Avoid_: Attraction, monument, check-in

**Visit**:
A place the pilgrim says they have been to, with a day, a month or a year if they remember it. One
per place. It is never proof of worship.
_Avoid_: Darshan count, verified visit

**Planned**:
A place or circuit the pilgrim wants to visit. A place can be visited and planned at once. Saved rows
call it the wishlist.

**Collection**:
A tradition or group a place belongs to, such as Char Dham or Shakti Peethas. A place can be in
several.

**Points**:
What the visited places add up to. Each place counts once, at its best collection, and toward every
collection it is in. Points celebrate circuits and breadth. They never rate a shrine, devotion or a
person's faith. See [ADR 0023](../adr/0023-sacred-india-passport-catalogue-and-points.md).
_Avoid_: Soul Score, spiritual rank, currency

**Circuit**:
A ready-made journey through several places. Planning one plans its places. It has no points of its
own.

**Level** and **Badge**:
Names for points reached and for circuits or numbers of places completed. Both are worked out from
the visits and never saved.

**Guest Draft**:
The passport of someone who has not signed in. It stays in their browser and joins their account when
they sign in.

**Leaderboard Name**:
The name a pilgrim chose for the leaderboard. Nobody is listed until they choose to join. Others see
that name, the points and the number of places, never which places.
_Avoid_: Account name, email, player id

**Trip Stamp**:
A visit added because a Citius trip went there. It goes away if the trip was refunded or cancelled,
unless the pilgrim recorded the place themselves as well. A note or date they wrote on it is kept unseen
and returns if they mark the place themselves.

## Passport content rules

- Every place is checked against an official temple, state tourism, ASI or UNESCO page where one
  exists. The sources, corrections and open points are in `catalogue-sources.json` beside this file.
- Descriptions are our own, plain and respectful. Where traditions disagree, say so and take no side.
- Map points are approximate and are not directions.

## The retired quiz

Social Edition 001 left the site with the passport pages (owner, 2026-12-30: "Yes, the quiz can
go"). Its table `sacredBharatEditionEvents`, the rows in it, the Convex functions and the
`public.sacred_bharat_001` switch are still there and nothing on the website uses them. Dropping them
is a later release, with its own decision about the data.

## First tracker

The passport reuses the saved rows of the tracker retired in 2026: visits, wishlists, passport
profiles and private groups. Its older words mean:

- **Darshan**: a Visit. **Wishlist**: Planned. **Yatri**: the signed-in pilgrim.
- **Soul Score**, **Temple Points**, **Spiritual Trail** and **Challenge**: the scoring of ADR 0003,
  replaced on 2026-12-30. A trail saved in a wishlist still opens.
- **Private Group**: kept in code, with no page and no new work.
- **AI Journey Planner** and **Sacred Planning Handoff**: the Trip planner page uses both.

These rows must survive. They stay separate from the retired quiz's events and from Citius Connect, and
deleting or moving them needs its own data-authority decision.
