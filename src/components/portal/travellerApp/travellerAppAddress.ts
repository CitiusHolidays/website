import { type TravellerAppPartId, travellerAppPart } from "./travellerAppParts";

/**
 * Where a Job Card's page stands: `?tab=app&part=<part>`, and `&full=1` when the part has the whole
 * page. No `tab` is the Job Card itself, so every older link still opens it.
 */
export interface TravellerAppAddress {
  /** The part has the page to itself, without the list and the Job Card's head. */
  full: boolean;
  part: TravellerAppPartId | null;
  tab: "app" | "card";
}

export function readTravellerAppAddress(params: URLSearchParams): TravellerAppAddress {
  if (params.get("tab") !== "app") {
    return { full: false, part: null, tab: "card" };
  }
  const part = travellerAppPart(params.get("part"))?.id ?? null;
  return { full: part !== null && params.get("full") === "1", part, tab: "app" };
}

export function jobCardHref(jobCardId: string) {
  return `/portal/job-cards/${encodeURIComponent(jobCardId)}`;
}

/** The address of the tab, or of one part of it. */
export function travellerAppHref(
  jobCardId: string,
  part: TravellerAppPartId | null = null,
  { full = false }: { full?: boolean } = {}
) {
  const query = new URLSearchParams({ tab: "app" });
  if (part) {
    query.set("part", part);
  }
  if (part && full) {
    query.set("full", "1");
  }
  return `${jobCardHref(jobCardId)}?${query}`;
}

/** Sections of the Job Card that became parts of the app: their old addresses open the part. */
const MOVED_SECTIONS: ReadonlyMap<string, TravellerAppPartId> = new Map([
  ["#job-card-customer-invites", "invites"],
  ["#job-card-feedback", "feedback"],
]);

export function movedSectionPart(hash: string) {
  return MOVED_SECTIONS.get(hash) ?? null;
}
