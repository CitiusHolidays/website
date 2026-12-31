/**
 * The server's view of the shared passport rules. Places, points, levels and circuits live in
 * src/data/sacredBharat and src/lib/sacredBharat, which the website reads too: never copy them here.
 */

import { CIRCUITS } from "../../src/data/sacredBharat/circuits";
import { resolveSiteId } from "../../src/lib/sacredBharat/catalogue";
import { levelForPoints, scorePassport, visitedSites } from "../../src/lib/sacredBharat/scoring";

/** Today's id for a saved one. An id that was never ours is left as it was saved. */
export function resolveCanonicalTempleId(templeId: string): string {
  return resolveSiteId(templeId) ?? templeId;
}

export function normalizeVisitedSet(templeIds: string[]): Set<string> {
  return visitedSites(templeIds);
}

export function computeScore(templeIds: string[]): number {
  return scorePassport(templeIds).points;
}

export function getLevelForScore(score: number) {
  const { level, next } = levelForPoints(score);
  return {
    maxScore: next ? next.minPoints - 1 : null,
    minScore: level.minPoints,
    slug: level.id,
    title: level.name,
  };
}

export function computeProgressSummary(templeIds: string[]) {
  const visited = visitedSites(templeIds);
  const { level, placeCount, points } = scorePassport(visited);
  return {
    completedTrailCount: CIRCUITS.filter(({ siteIds }) => siteIds.every((id) => visited.has(id)))
      .length,
    levelSlug: level.id,
    levelTitle: level.name,
    score: points,
    templeCount: placeCount,
    totalTrails: CIRCUITS.length,
  };
}
