import { BADGES } from "@/data/sacredBharat/badges";
import { CIRCUITS } from "@/data/sacredBharat/circuits";
import { COLLECTIONS, type CollectionId } from "@/data/sacredBharat/collections";
import { SITE_DESCRIPTIONS } from "@/data/sacredBharat/siteDescriptions";
import { type SacredSite, SITES } from "@/data/sacredBharat/sites";
import { getCircuit, getSite, sitePoints } from "@/lib/sacredBharat/catalogue";
import { distanceKm } from "@/lib/sacredBharat/distance";
import { visitedSites } from "@/lib/sacredBharat/scoring";
import type { PassportSnapshot } from "./passportStore";

/** What the screens work out from the catalogue and the passport. Nothing here is saved. */

export const PLACE_COUNT = SITES.length;
export const BADGE_BY_ID = new Map(BADGES.map((badge) => [badge.id, badge]));
export const COLLECTION_BY_ID = new Map(COLLECTIONS.map((entry) => [entry.id, entry]));
export const STATES = [...new Set(SITES.map((site) => site.state))].sort((left, right) =>
  left.localeCompare(right)
);
/** Best first, as the approved list has it: a place worth more points comes earlier. */
const LISTED_SITES = SITES.map((site, index) => ({ index, points: sitePoints(site), site }))
  .sort((left, right) => right.points - left.points || left.index - right.index)
  .map(({ site }) => site);

export const SITES_BY_COLLECTION = new Map<CollectionId, readonly SacredSite[]>(
  COLLECTIONS.map(({ id }) => [id, SITES.filter((site) => site.collections.includes(id))])
);
export const SITES_BY_CIRCUIT = new Map<string, readonly SacredSite[]>(
  CIRCUITS.map(({ id, siteIds }) => [id, siteIds.flatMap((siteId) => getSite(siteId) ?? [])])
);

const SPACES = /\s+/u;
const MARKS = /\p{M}/gu;
const fold = (text: string) => text.normalize("NFD").replace(MARKS, "").toLowerCase();

const holdsAll = (text: string, words: readonly string[]) =>
  words.every((word) => text.includes(word));

const SEARCH_TEXT = new Map(
  SITES.map((site) => [
    site.id,
    fold(
      [
        site.name,
        site.place,
        site.state,
        site.dedicatedTo,
        SITE_DESCRIPTIONS.get(site.id) ?? "",
        ...site.collections.map((id) => COLLECTION_BY_ID.get(id)?.name ?? ""),
      ].join(" ")
    ),
  ])
);

export interface PlaceFilter {
  collection: CollectionId | "";
  search: string;
  state: string;
}

export const NO_FILTER: PlaceFilter = { collection: "", search: "", state: "" };
export const isFiltering = ({ collection, search, state }: PlaceFilter) =>
  Boolean(collection || state || search.trim());

/** Places that match, those named after the search first. */
export function findPlaces({ collection, search, state }: PlaceFilter): readonly SacredSite[] {
  const words = fold(search).split(SPACES).filter(Boolean);
  const found = LISTED_SITES.filter(
    (site) =>
      (!collection || site.collections.includes(collection)) &&
      (!state || site.state === state) &&
      holdsAll(SEARCH_TEXT.get(site.id) ?? "", words)
  );
  if (words.length === 0) {
    return found;
  }
  const isNamed = ({ name, place }: SacredSite) => holdsAll(fold(`${name} ${place}`), words);
  return [...found.filter(isNamed), ...found.filter((site) => !isNamed(site))];
}

export interface PassportView {
  lastVisited: SacredSite | null;
  /** Whole circuits that were planned in the first tracker. */
  plannedCircuits: readonly { id: string; name: string }[];
  visitedIds: ReadonlySet<string>;
  /** Planned places that were not visited yet. A visited one keeps its plan, unseen. */
  wishes: readonly SacredSite[];
  wishIds: ReadonlySet<string>;
}

export function viewOf({ planned, visits }: PassportSnapshot): PassportView {
  const visitedIds = visitedSites(visits.map(({ templeId }) => templeId));
  const wishes = planned.flatMap(({ itemId, itemType }) => {
    const site = itemType === "temple" ? getSite(itemId) : null;
    return site && !visitedIds.has(site.id) ? [site] : [];
  });
  return {
    lastVisited: getSite(visits.at(-1)?.templeId ?? ""),
    plannedCircuits: planned.flatMap(({ itemId, itemType }) => {
      const circuit = itemType === "trail" ? getCircuit(itemId) : null;
      return circuit ? [{ id: circuit.id, name: circuit.name }] : [];
    }),
    visitedIds,
    wishes,
    wishIds: new Set(wishes.map(({ id }) => id)),
  };
}

/** Unvisited, unplanned places nearest to one, in a straight line. */
export function placesNear(site: SacredSite, { visitedIds, wishIds }: PassportView, count: number) {
  return SITES.filter(({ id }) => id !== site.id && !(visitedIds.has(id) || wishIds.has(id)))
    .map((other) => ({ km: distanceKm(site, other), other }))
    .sort((left, right) => left.km - right.km)
    .slice(0, count)
    .map(({ other }) => other);
}

/** The next place to offer: the first wish, or the nearest place to the last visit. */
export function nextPlace(view: PassportView) {
  return (
    view.wishes[0] ?? (view.lastVisited ? (placesNear(view.lastVisited, view, 1)[0] ?? null) : null)
  );
}
