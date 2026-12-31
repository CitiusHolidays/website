const EARTH_DIAMETER_KM = 12_742;
const RADIANS = Math.PI / 180;

interface Spot {
  lat: number;
  lon: number;
}

/**
 * The straight line between two places, in kilometres. Roads are longer, and much longer in the
 * mountains, so anything shown to people says that it is a straight line.
 */
export function distanceKm(from: Spot, to: Spot) {
  const north = Math.sin(((to.lat - from.lat) * RADIANS) / 2);
  const east = Math.sin(((to.lon - from.lon) * RADIANS) / 2);
  const share = north ** 2 + Math.cos(from.lat * RADIANS) * Math.cos(to.lat * RADIANS) * east ** 2;
  return EARTH_DIAMETER_KM * Math.asin(Math.sqrt(share));
}
