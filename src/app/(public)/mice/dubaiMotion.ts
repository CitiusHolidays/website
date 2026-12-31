/** What happens when in the Dubai painting. The shader in dubaiPainting.ts only draws it. */

const LONGEST_FRAME = 0.1;

/** Seconds the scene has really been running. A pause, or a frame that came late, adds no jump. */
export function sceneClock() {
  let elapsed = 0;
  let previous: number | undefined;
  return {
    pause() {
      previous = undefined;
    },
    tick(now: number) {
      if (previous !== undefined) {
        elapsed += Math.min((now - previous) / 1000, LONGEST_FRAME);
      }
      previous = now;
      return elapsed;
    },
  };
}

// Pixels across the 1672-wide painting. Both ends are behind the rocks.
const ABRA_EAST = 1625;
const ABRA_WEST = 105;
const ABRA_CROSSING = 80;
const ABRA_EVERY = 125;
const ABRA_FIRST = 3;

/** One lit abra crosses, then the water is empty for a while. It comes back the other way. */
export function abraTrip(seconds: number) {
  const trip = Math.max(0, Math.floor((seconds - ABRA_FIRST) / ABRA_EVERY));
  const across = Math.min(
    1,
    Math.max(0, (seconds - ABRA_FIRST - trip * ABRA_EVERY) / ABRA_CROSSING)
  );
  const westbound = trip % 2 === 0;
  const [from, to] = westbound ? [ABRA_EAST, ABRA_WEST] : [ABRA_WEST, ABRA_EAST];
  return { facing: westbound ? -1 : 1, x: from + (to - from) * across };
}

const PLANE_FIRST = 0.8;
const PLANE_EVERY = 75;
// Half a plane and its lights, so it starts and ends outside the picture.
const PLANE_MARGIN = 45;
// Its line through the open sky: below the header, above the card, behind the tower at x 851.
const PLANE_AT_TOWER = 168;
/** How far the line rises for every pixel it goes east. */
export const PLANE_CLIMB = 0.07;

/**
 * A plane climbs across what the visitor can see of the sky, left to right are its painting pixels.
 * A phone sees a narrow slice, so it crosses that more slowly. Then the sky is empty, and it returns.
 */
export function planeTrip(seconds: number, left: number, right: number) {
  const trip = Math.max(0, Math.floor((seconds - PLANE_FIRST) / PLANE_EVERY));
  const span = right - left + 2 * PLANE_MARGIN;
  const crossing = 8 + span / 160;
  const across = Math.min(1, Math.max(0, (seconds - PLANE_FIRST - trip * PLANE_EVERY) / crossing));
  const eastbound = trip % 2 === 0;
  const x = left - PLANE_MARGIN + span * (eastbound ? across : 1 - across);
  return { facing: eastbound ? 1 : -1, x, y: PLANE_AT_TOWER - (x - 851) * PLANE_CLIMB };
}

// Panes in the painted towers: where, whether it is painted lit, seconds between changes, head start.
const PANES = [
  [441, 430, -1, 37, 28],
  [464.1, 447.4, -1, 43, 9],
  [471.5, 408.8, -1, 53, 36],
  [440, 418, 1, 47, 41],
  [592.4, 373.5, -1, 59, 43],
  [1214.4, 420.4, -1, 41, 29],
  [1227.7, 430.7, 1, 61, 24],
  [1126, 431.5, 1, 39, 32],
  [1065, 446, -1, 49, 17],
  [715.5, 440, 1, 57, 33],
] as const;
const SWITCH_SECONDS = 0.7;

/** Every pane as x, y and how far it has gone from the painting, ready for the shader. */
export function windowLights(seconds: number) {
  return PANES.flatMap(([x, y, change, every, start]) => {
    const turns = (seconds + start) / every;
    const since = (turns % 1) * every;
    const changed = Math.floor(turns) % 2;
    const eased = Math.min(1, since / SWITCH_SECONDS);
    const settled = changed ? eased : 1 - eased;
    return [x, y, turns < 1 ? 0 : change * settled];
  });
}
