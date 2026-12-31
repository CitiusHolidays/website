import { JOURNEY_NOTES } from "../../data/sacredBharat/journeyNotes";
import { type SacredSite, SITES } from "../../data/sacredBharat/sites";
import { getCircuit, getSite, sitePoints } from "./catalogue";
import { visitedSites } from "./scoring";

const NEARBY_KM = 250;
const NEARBY_LIMIT = 4;
const KM_PER_DEGREE = 111;

/** Straight-line distance, near enough to say which places belong in one journey. */
function distanceKm(from: SacredSite, to: SacredSite) {
  const middle = (((from.lat + to.lat) / 2) * Math.PI) / 180;
  return Math.hypot(from.lat - to.lat, (from.lon - to.lon) * Math.cos(middle)) * KM_PER_DEGREE;
}

const placeSummary = (site: SacredSite) => ({
  city: site.place,
  id: site.id,
  name: site.name,
  points: sitePoints(site),
});

/** What we know for planning a journey to one place. A detail we do not have is null. */
export function getTempleJourneyPlan(id: string, visitedIds: Iterable<string> = []) {
  const site = getSite(id);
  if (!site) {
    return null;
  }
  const visited = visitedSites(visitedIds);
  const notes = JOURNEY_NOTES.get(site.id);
  const nearbySacredPlaces = SITES.filter((other) => other.id !== site.id)
    .map((other) => ({ km: distanceKm(site, other), other }))
    .filter(({ km }) => km <= NEARBY_KM)
    .sort((left, right) => left.km - right.km)
    .slice(0, NEARBY_LIMIT)
    .map(({ other }) => ({ ...placeSummary(other), visited: visited.has(other.id) }));
  return {
    background: notes?.background ?? null,
    bestSeason: notes?.bestSeason ?? null,
    estimatedDays: notes?.estimatedDays ?? null,
    nearbySacredPlaces,
    nearestAirport: notes?.nearestAirport ?? null,
    pointsAvailable: sitePoints(site),
    suggestedNextTempleId: nearbySacredPlaces.find((place) => !place.visited)?.id ?? null,
    temple: { ...placeSummary(site), state: site.state },
    visited: visited.has(site.id),
  };
}

/** Unvisited places worth the most points, optionally from one circuit. */
export function suggestNextJourneys(
  visitedIds: Iterable<string> = [],
  { limit = 3, trailSlug }: { limit?: number; trailSlug?: string } = {}
) {
  const visited = visitedSites(visitedIds);
  const circuit = trailSlug ? getCircuit(trailSlug) : null;
  const within = circuit?.siteIds.length ? new Set(circuit.siteIds) : null;
  return SITES.filter((site) => !visited.has(site.id) && (!within || within.has(site.id)))
    .sort((left, right) => sitePoints(right) - sitePoints(left))
    .slice(0, limit)
    .flatMap((site) => getTempleJourneyPlan(site.id, visited) ?? []);
}
