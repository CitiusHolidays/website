import type { PortalFlightItineraryGroup } from "../portalViewTypes";
import type { FlightImportGroup } from "./spreadsheetModalRuntime";

type SavedSegment = PortalFlightItineraryGroup["segments"][number];

export interface FlightImportPlan {
  createCount: number;
  /** Saved flights the upload deletes: their group is in the file and they are not. */
  removed: Array<{ groupName: string; segment: SavedSegment }>;
  updateCount: number;
  updatedKeys: ReadonlySet<string>;
}

/** The key the server saves a group under, from its sheet and its position there. */
function flightGroupKey(group: FlightImportGroup) {
  return `${group.sourceSheet.trim().toLowerCase()}|${group.groupIndex}`;
}

/** What `commitFlightImport` will do with these groups, given the flights the Job Card has now. */
export function planFlightImport(
  groups: readonly FlightImportGroup[],
  savedGroups: readonly PortalFlightItineraryGroup[]
): FlightImportPlan {
  const savedByKey = new Map(
    savedGroups.flatMap((group) => (group.importKey ? [[group.importKey, group] as const] : []))
  );
  const removed: FlightImportPlan["removed"] = [];
  const updatedKeys = new Set<string>();
  let segmentCount = 0;
  for (const group of groups) {
    segmentCount += group.segments.length;
    const incoming = new Set(group.segments.map((segment) => segment.importKey));
    const saved = savedByKey.get(flightGroupKey(group));
    for (const segment of saved?.segments ?? []) {
      if (incoming.has(segment.importKey)) {
        updatedKeys.add(segment.importKey);
      } else {
        removed.push({ groupName: saved?.name ?? group.name, segment });
      }
    }
  }
  return {
    createCount: segmentCount - updatedKeys.size,
    removed,
    updateCount: updatedKeys.size,
    updatedKeys,
  };
}
