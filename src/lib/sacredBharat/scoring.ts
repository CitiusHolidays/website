import { BADGES, type SacredBadge } from "../../data/sacredBharat/badges";
import { COLLECTIONS, type CollectionId } from "../../data/sacredBharat/collections";
import { LEVELS } from "../../data/sacredBharat/levels";
import { SITES } from "../../data/sacredBharat/sites";
import { getCircuit, getSite, resolveSiteId, sitePoints } from "./catalogue";

export type SacredLevel = (typeof LEVELS)[number];

/** Known places only, each once, whatever ids they were saved under. */
export function visitedSites(ids: Iterable<string>): Set<string> {
  const visited = new Set<string>();
  for (const id of ids) {
    const siteId = resolveSiteId(id);
    if (siteId) {
      visited.add(siteId);
    }
  }
  return visited;
}

export const MAX_POINTS = SITES.reduce((total, site) => total + sitePoints(site), 0);

export function levelForPoints(points: number): { level: SacredLevel; next: SacredLevel | null } {
  const reached = LEVELS.filter((level) => points >= level.minPoints).length;
  return { level: LEVELS[Math.max(0, reached - 1)], next: LEVELS[reached] ?? null };
}

function badgeProgress(
  { rule }: SacredBadge,
  visited: ReadonlySet<string>,
  countByCollection: ReadonlyMap<CollectionId, number>
) {
  if (rule.kind === "places") {
    return { have: visited.size, need: rule.count };
  }
  if (rule.kind === "collection") {
    return { have: countByCollection.get(rule.collection) ?? 0, need: rule.count };
  }
  const siteIds = getCircuit(rule.circuitId)?.siteIds ?? [];
  return { have: siteIds.filter((id) => visited.has(id)).length, need: siteIds.length };
}

/**
 * The one scoring function, used by the website and the server.
 * A place counts once, at its best collection, and toward every collection it is in.
 */
export function scorePassport(ids: Iterable<string>) {
  const visited = visitedSites(ids);
  const countByCollection = new Map<CollectionId, number>();
  let points = 0;
  for (const id of visited) {
    const site = getSite(id);
    if (site) {
      points += sitePoints(site);
      for (const collection of site.collections) {
        countByCollection.set(collection, (countByCollection.get(collection) ?? 0) + 1);
      }
    }
  }
  const { level, next } = levelForPoints(points);
  return {
    badges: BADGES.map((badge) => {
      const { have, need } = badgeProgress(badge, visited, countByCollection);
      return { earned: need > 0 && have >= need, have: Math.min(have, need), id: badge.id, need };
    }),
    collections: COLLECTIONS.map(({ id }) => ({
      id,
      total: SITES.filter((site) => site.collections.includes(id)).length,
      visited: countByCollection.get(id) ?? 0,
    })),
    level,
    nextLevel: next,
    placeCount: visited.size,
    points,
    siteIds: [...visited],
  };
}
