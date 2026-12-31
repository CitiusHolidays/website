# Sacred Bharat

Guests keep a passport of the sacred places they have been to: a map of 182 lamps, a list, points,
badges, a trip planner and a leaderboard. Everything but the leaderboard works without signing in.

## Sub-features

- `sacred-bharat` the start page renders "Start my passport" without page or console errors.
- `sacred-bharat-play` marking a place in `/sacred-bharat/places` lights its lamp, and a reload keeps it.
- `sacred-bharat-trail` an old trail address such as `/sacred-bharat/trails/shiva-trail` opens `/sacred-bharat`.

## How to get to it (user POV)

- Open `/sacred-bharat` directly.

## Driving it with agent-browser smoke

Preconditions:

- Doctor exits 0.

- **Landing.** `bun scripts/browser-smoke.ts --profiles public --cases sacred-bharat --strict`.
- **Trail.** Covered by `bun run test:e2e:public-instant` (`/sacred-bharat/trails/shiva-trail`).
- **Proof.** Keep `.scratch/browser-smoke/sacred-bharat.{json,png}` in the evidence directory.

## Gotchas

- Someone with visits is taken from the start page to `/sacred-bharat/passport`. Clear
  `citius-sacred-bharat-draft` from local storage to see the start page again.
- A browser that draws WebGL in software shows the still map. That is intended.
- Guest-to-account merge (`e2e/specs/sacred-bharat-guest-merge.spec.ts`) needs the seeded E2E target.
