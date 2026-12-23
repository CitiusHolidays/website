"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { useTrackedPaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { coverDates, coverTag, listLine } from "./coverWords";
import { TRIP } from "./usePhotoDesk";

const MOST_GROUPS = 200;
const CHOSEN_PHOTO = "/trip-photo/";

/** What stands in for a trip without its own photo. */
export type StandIn = "destination page" | "none" | "website";

function standInOf(cover: { path: string } | null): StandIn {
  if (!cover) {
    return "none";
  }
  return cover.path.startsWith(CHOSEN_PHOTO) ? "destination page" : "website";
}

/**
 * The words on the cover for the whole trip or one group, and the picture the app shows when the
 * trip has none of its own. The Job Card around this part already reads the trip, so asking for
 * the same again costs nothing.
 */
export function useCover(jobCardId: string, key: string) {
  const card = useQuery(api.crm.jobCards.getCommandCenter, { jobCardId });
  const batches = useTrackedPaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    key === TRIP ? "skip" : { jobCardId },
    { initialNumItems: MOST_GROUPS }
  );
  const today = useActiveLocalReferenceDate(true);
  if (!card) {
    return;
  }
  const { destinationCover, jobCard } = card;
  const group = batches.results.find(({ id }) => id === key);
  // The same order as the app's own read (convex/customerApp.ts): the group's words, then the trip's.
  const dates = {
    end: group?.travelEndDate || jobCard.travelEndDate || "",
    start: group?.travelStartDate || jobCard.travelStartDate || "",
  };
  return {
    standIn: { from: standInOf(destinationCover), photo: destinationCover },
    words: {
      client: jobCard.clientName,
      dates: coverDates(dates),
      listLine: listLine(dates, today),
      place: group?.destination || jobCard.destination || "Destination to follow",
      tag: coverTag(dates, today),
    },
  };
}

export type Cover = NonNullable<ReturnType<typeof useCover>>;
