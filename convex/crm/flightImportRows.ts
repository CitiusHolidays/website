import type { Id } from "../_generated/dataModel";
import type { CommitFlightImportArgs } from "./flightImports";
import { flightGroupImportKey } from "./importProcessor";

/**
 * The rows a flight sheet saves. The upload writes them, and the question that comes before it
 * (`bookedFlightChanges.ts`) compares them, so that staff are asked about what is really saved.
 */

export type ImportGroup = CommitFlightImportArgs["groups"][number];

function summarizeGroup(group: ImportGroup) {
  const [first] = group.segments;
  // biome-ignore lint/style/useAtIndex: the Convex TypeScript target does not include Array.at.
  const last = group.segments[group.segments.length - 1] ?? first;
  const airlines = [...new Set(group.segments.flatMap(({ airline }) => airline || []))];
  return {
    airline: airlines.join(" / "),
    arrivalDate: last?.dateLabel ?? "",
    departureDate: first?.dateLabel ?? "",
    flightNumber: group.segments.flatMap(({ flightNumber }) => flightNumber || []).join(" / "),
    route: [first?.origin, last?.destination].filter(Boolean).join(" - "),
  };
}

export function importedFlight(group: ImportGroup, travelBatchId: Id<"travelBatches"> | undefined) {
  return {
    ...summarizeGroup(group),
    importKey: flightGroupImportKey(group.sourceSheet, group.groupIndex),
    name: group.name.trim() || `${group.sourceSheet} itinerary ${group.groupIndex + 1}`,
    sourceGroupIndex: group.groupIndex,
    sourceSheet: group.sourceSheet,
    ticketingType: "Imported Itinerary",
    totalSeats: 0,
    travelBatchId,
  };
}

export function importedLegs(group: ImportGroup) {
  return group.segments.map((segment) => ({
    airline: segment.airline,
    arriveTime: segment.arriveTime ?? "",
    dateLabel: segment.dateLabel,
    departTime: segment.departTime ?? "",
    destination: segment.destination,
    duration: segment.duration ?? "",
    flightNumber: segment.flightNumber,
    importKey:
      segment.importKey ||
      `${flightGroupImportKey(group.sourceSheet, group.groupIndex)}|${segment.segmentIndex ?? 0}`,
    origin: segment.origin,
    segmentIndex: segment.segmentIndex ?? 0,
    sourceGroupIndex: segment.sourceGroupIndex ?? group.groupIndex,
    sourceRowNumber: segment.sourceRowNumber,
    sourceSheet: segment.sourceSheet ?? group.sourceSheet,
    transit: segment.transit ?? "",
  }));
}

/**
 * Which saved leg each leg of the sheet replaces, and the saved legs that go: a leg stays the same
 * row as long as its key is in the sheet.
 */
export function replacedLegs<Saved extends { importKey: string }>(
  legs: ReturnType<typeof importedLegs>,
  saved: readonly Saved[]
) {
  const keys = new Set(legs.map(({ importKey }) => importKey));
  const savedByKey = new Map(saved.map((leg) => [leg.importKey, leg]));
  return {
    gone: saved.filter(({ importKey }) => !keys.has(importKey)),
    written: legs.map((fields) => ({ fields, saved: savedByKey.get(fields.importKey) })),
  };
}
