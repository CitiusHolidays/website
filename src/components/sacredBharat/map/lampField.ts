import { clamp } from "./camera";
import type { MapPlace } from "./types";

/** The middle of India on the flattened map, and how much a degree of longitude shrinks there. */
const MIDDLE = { lat: 22, lon: 82.8 };
const LONGITUDE_SCALE = Math.cos((MIDDLE.lat * Math.PI) / 180);
const GOLDEN_RATIO = 0.618_03;
/** Zoom steps the lamps are laid out for. Between two of them their spots are blended. */
const ZOOM_STEPS = [1, 1.6, 2.6, 4.2, 7, 14];
export const MAX_ZOOM = 14;
/** Lamps keep this many radii between their middles. */
const ELBOW_ROOM = 2.45;
const ROUNDS = 90;
const PULLING_ROUNDS = 70;
const PULL = 0.03;

export interface FieldSpot {
  x: number;
  z: number;
}

interface Layout {
  radius: number;
  x: Float32Array;
  z: Float32Array;
}

/** Places on the flattened map, with their middle at zero. Two at one address are a hair apart. */
export function flattenPlaces(places: readonly MapPlace[], spanDegrees = 0) {
  const spots = places.map(({ lat, lon }, index) => ({
    x: (lon - MIDDLE.lon) * LONGITUDE_SCALE + (index % 7) * 1e-4,
    z: MIDDLE.lat - lat + (index % 5) * 1e-4,
  }));
  const middleOf = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
  const halfOf = (values: number[]) => (Math.max(...values) - Math.min(...values)) / 2;
  const xs = spots.map((spot) => spot.x);
  const zs = spots.map((spot) => spot.z);
  const middle = { x: middleOf(xs), z: middleOf(zs) };
  return {
    halfDepth: Math.max(halfOf(zs), spanDegrees / 2),
    halfWidth: Math.max(halfOf(xs), spanDegrees / 2),
    spots: spots.map((spot) => ({ x: spot.x - middle.x, z: spot.z - middle.z })),
  };
}

export const seedOf = (index: number) => (index * GOLDEN_RATIO) % 1;
export const yawOf = (index: number) => ((((index * 37) % 44) - 52) * Math.PI) / 180;

function pushApart(x: Float32Array, z: Float32Array, one: number, other: number, gap: number) {
  const across = x[one] - x[other];
  const along = z[one] - z[other];
  const apart = Math.hypot(across, along) || 0.001;
  if (apart < gap) {
    const push = ((gap - apart) / apart) * 0.5;
    x[one] += across * push;
    x[other] -= across * push;
    z[one] += along * push;
    z[other] -= along * push;
  }
}

/**
 * Pushes apart lamps that would touch, and pulls each back toward its true spot. It begins from the
 * layout one step farther out, so that neighbours keep their sides while the map comes closer.
 */
function spreadApart(spots: readonly FieldSpot[], gap: number, from?: Layout) {
  const x = from ? Float32Array.from(from.x) : Float32Array.from(spots, (spot) => spot.x);
  const z = from ? Float32Array.from(from.z) : Float32Array.from(spots, (spot) => spot.z);
  const order = spots.map((_, index) => index);
  for (let round = 0; round < ROUNDS; round += 1) {
    // Sorted from west to east, a lamp only has to look at the few beside it.
    order.sort((left, right) => x[left] - x[right] || left - right);
    for (const [at, one] of order.entries()) {
      for (let next = at + 1; next < order.length; next += 1) {
        const other = order[next];
        if (x[one] - x[other] < -gap * 1.5) {
          break;
        }
        pushApart(x, z, one, other, gap);
      }
    }
    if (round < PULLING_ROUNDS) {
      for (const [index, spot] of spots.entries()) {
        x[index] += (spot.x - x[index]) * PULL;
        z[index] += (spot.z - z[index]) * PULL;
      }
    }
  }
  return { x, z };
}

/** Where every lamp floats at any zoom. Crowded lamps are eased apart, less the closer you are. */
export function createLampField(
  spots: readonly FieldSpot[],
  { minRadius, unitPixels }: { minRadius: number; unitPixels: number }
) {
  const layouts = new Map<number, Layout>();
  const radiusAt = (zoom: number) =>
    clamp(0, clamp(minRadius, unitPixels * 0.33, 8.5) * zoom ** 0.66, 52) / (unitPixels * zoom);

  const layoutAt = (zoom: number): Layout => {
    const known = layouts.get(zoom);
    if (known) {
      return known;
    }
    const radius = radiusAt(zoom);
    const step = ZOOM_STEPS.indexOf(zoom);
    const fartherOut = step > 0 ? layoutAt(ZOOM_STEPS[step - 1]) : undefined;
    const layout = { radius, ...spreadApart(spots, radius * ELBOW_ROOM, fartherOut) };
    layouts.set(zoom, layout);
    return layout;
  };

  /** Writes the spots into the given arrays and answers with the size of a lamp there. */
  return (zoom: number, x: Float32Array, z: Float32Array) => {
    const above = clamp(
      1,
      ZOOM_STEPS.findIndex((step) => step > zoom),
      ZOOM_STEPS.length - 1
    );
    const upper = zoom >= MAX_ZOOM ? ZOOM_STEPS.length - 1 : above;
    const low = ZOOM_STEPS[upper - 1];
    const high = ZOOM_STEPS[upper];
    const share = clamp(0, Math.log(zoom / low) / Math.log(high / low), 1);
    const from = layoutAt(low);
    if (share === 0) {
      x.set(from.x);
      z.set(from.z);
      return from.radius;
    }
    const to = layoutAt(high);
    for (let index = 0; index < spots.length; index += 1) {
      x[index] = from.x[index] + (to.x[index] - from.x[index]) * share;
      z[index] = from.z[index] + (to.z[index] - from.z[index]) * share;
    }
    return from.radius * (to.radius / from.radius) ** share;
  };
}

export type LampField = ReturnType<typeof createLampField>;
