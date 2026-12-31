# ADR 0023: Sacred India passport catalogue and points

## Status

Accepted (2026-12-30). Replaces [ADR 0003](0003-sacred-bharat-weighted-temple-scoring.md).

## Context

The owner chose a passport of sacred places as the next Sacred Bharat, and gave a site to follow for
its idea, not its look. That site scores the circuits a place belongs to. ADR 0003 scored how
significant each temple was, and kept one copy of the numbers for the website and one for the server.

## Decision

1. **One list.** Places, collections, circuits, levels and badges live once, in
   `src/data/sacredBharat/`. `src/lib/sacredBharat/scoring.ts` is the only scoring function. The
   website and Convex both import them.
2. **A place scores once,** at the best of its collections (65 to 250 points), and counts toward
   every collection it is in. Finishing a circuit or a badge adds no points.
3. **Points celebrate circuits and breadth.** They never rate how sacred a place is.
4. **182 places:** the 180 of the idea site, corrected, plus Swaminarayan Akshardham and Nashik
   Panchavati from our first list. There are 13 collections, 21 circuits, 19 badges and 6 levels
   (0, 300, 1,000, 2,500, 5,000 and 9,000 points). The most anyone can score is 16,360.
5. **Every place has a source.** `docs/sacred-bharat/catalogue-sources.json` records the pages
   checked, what was corrected and what is still open. No page and no server code loads it.
6. **A saved id is never dropped.** `savedIds.ts` maps the old ones. `ujjain`, once the city, is now
   the Mahakaleshwar temple, so holding both old ids is one visit and one score. An old trail opens
   as the circuit with the same places where there is one, and otherwise under its old name.

## Consequences

- Scores and levels change for everyone on the first tracker. They are worked out when read, so no
  saved row changes for it.
- Adding or removing a place changes the maximum, and the catalogue test asks for the new number.
- Lists of Shakti Peethas differ between traditions. Ours is a selection, and says so.

## Alternatives considered

- **Keep the significance weights and add places:** rejected by the owner, and each new place would
  need a judgement of how sacred it is.
- **Use the idea site's ids:** its `ujjain` is our `mahakaleshwar`, and several of its ids name a
  different temple. Keeping ours leaves saved visits as they are.
