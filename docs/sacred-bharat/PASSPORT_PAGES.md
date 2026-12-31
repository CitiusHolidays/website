# Sacred India passport: how the pages work

The words are in [CONTEXT.md](CONTEXT.md), the data and server functions in
[PASSPORT_FUNCTIONS.md](PASSPORT_FUNCTIONS.md), the addresses in [UX_MAP.md](../UX_MAP.md). The look
was approved by the owner on 2026-12-31.

## Where things are

| In `src/components/sacredBharat/` | Holds |
| --- | --- |
| `passport/*Screen.tsx` | One file per screen |
| `passport/passportStore.ts` | The passport every screen reads and changes. No React, no browser, no server |
| `passport/unanswered.ts` | The changes the account has not answered, and what a refusal puts back |
| `passport/passport.ts` | That store, on this browser's storage |
| `passport/passportAccount.ts` | Attaches a signed-in account. Loaded only for someone who is signed in |
| `passport/moves.ts` | What a player can do, with the words the game answers |
| `passport/GameSession.tsx` | The layout: opens the passport, shows notices, speaks to screen readers |
| `map/` | The map of lamps |
| `JourneyPlannerPanel.js` | The AI's first idea of a route |

## Saving

- **Guest:** in local storage, under `citius-sacred-bharat-draft`. Nothing is sent. Tabs follow each
  other. If the browser keeps nothing, the page says so and play goes on.
- **After sign-in:** the guest's passport joins the account once and then leaves the browser. If that
  fails it stays, with "Try again".
- **Account:** a change shows at once and is taken back, with a message, if the server refuses. Until
  the server has a new mark, a copy waits in local storage, so closing the page too early loses
  nothing: the next visit sends it.
- **A refusal** puts back what this browser held before the change, with its date and in its place.
  That may be a visit no account has yet. `unanswered.ts` keeps count, also for several changes at
  once and for answers that arrive after signing out.
- **The AI planner** gets the place someone picks, never their passport.
- Marking a planned place keeps the plan, unseen. Undo brings it back.

## The map

- The screens hand `SacredMap` what is lit, planned, dimmed, named and chosen. They do not know how
  it is painted.
- `lampMap.ts` owns the camera, the presses and which lamps burn. It paints through a `LampDrawing`
  (`types.ts`). There are two: `drawing3d.ts` and `drawingStill.ts`. A new look is a new one.
- `stage.ts` picks. Every map starts as the still picture. The big ones change to 3D when it has
  arrived. They go back to the still picture without WebGL, when the graphics context is lost, or
  when the device stays slow. One graphics context exists, and it is given back when someone leaves
  the game.
- Nothing is drawn while the map is at rest, out of sight or in a hidden tab. Movement ends about
  five seconds after the last touch. With reduced motion nothing flies, flickers or flows.
- After changing the lamp, its light or the water, run `bun run sacred-lamps:bake`.
  It photographs the scene again for the still version.

## Distances

Shown distances are straight lines and say so. Road distances would need a routing source whose terms
let us store them.

## Pictures

| Asset | Made by | Licence |
| --- | --- | --- |
| Clay lamp, its light and the waves (`map/assets/`) | Ours, in Baku and Blender. The still pictures are photographed from our own scene | Ours |
| `/images/sacred-bharat/lamps.webp`, the share picture | Photographed from our own scene | Ours |
| `/images/sacred-bharat/001/varanasi.webp` | Penyulap, [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Boat_ride_at_sunrise,_on_the_Ganges,_Varanasi.jpg) | CC BY-SA 3.0 |
| `/images/sacred-bharat/001/madurai.webp` | Vyacheslav Argenberg, [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Meenakshi_Temple,_Gopuram,_Madurai,_India.jpg) | CC BY 4.0 |
| `/images/sacred-bharat/001/kedarnath.webp` | Shaq774, [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Kedarnath_Temple.jpg) | Public domain |

The photos are cropped and converted to WebP. The Trip planner names and links their authors. A trail
without a photo of ours shows its own lamps. No photo comes from social media.
