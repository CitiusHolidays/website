import { CIRCUITS } from "../../data/sacredBharat/circuits";
import { COLLECTIONS, type CollectionId } from "../../data/sacredBharat/collections";
import { RENAMED_SITE_IDS, RETIRED_TRAILS } from "../../data/sacredBharat/savedIds";
import { type SacredSite, SITES } from "../../data/sacredBharat/sites";

const SITE_BY_ID = new Map(SITES.map((site) => [site.id, site]));
const RENAMED_BY_ID = new Map(Object.entries(RENAMED_SITE_IDS));
const POINTS_BY_COLLECTION = new Map<CollectionId, number>(
  COLLECTIONS.map(({ id, points }) => [id, points])
);

/** The place a saved or supplied id means today, or null when it was never one of ours. */
export function resolveSiteId(id: string): string | null {
  const trimmed = id.trim();
  const current = RENAMED_BY_ID.get(trimmed) ?? trimmed;
  return SITE_BY_ID.has(current) ? current : null;
}

export function getSite(id: string): SacredSite | null {
  const current = resolveSiteId(id);
  return current ? (SITE_BY_ID.get(current) ?? null) : null;
}

/** A place scores once, at the best of its collections. */
export function sitePoints(site: SacredSite): number {
  return Math.max(...site.collections.map((id) => POINTS_BY_COLLECTION.get(id) ?? 0));
}

export interface PlannableCircuit {
  id: string;
  name: string;
  /** True for a trail of the first tracker: still shown when saved, no longer offered. */
  retired: boolean;
  siteIds: readonly string[];
}

const CIRCUIT_BY_ID = new Map<string, PlannableCircuit>(
  CIRCUITS.map(({ id, name, siteIds }) => [id, { id, name, retired: false, siteIds }])
);
const RETIRED_BY_ID = new Map(RETIRED_TRAILS.map((trail) => [trail.id, trail]));

/** The circuit a saved id means today. An old trail with a twin becomes that circuit. */
export function getCircuit(id: string): PlannableCircuit | null {
  const trimmed = id.trim();
  const trail = RETIRED_BY_ID.get(trimmed);
  if (!trail) {
    return CIRCUIT_BY_ID.get(trimmed) ?? null;
  }
  return trail.replacedBy
    ? (CIRCUIT_BY_ID.get(trail.replacedBy) ?? null)
    : { id: trail.id, name: trail.name, retired: true, siteIds: trail.siteIds };
}
