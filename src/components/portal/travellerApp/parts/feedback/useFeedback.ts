"use client";

import { api } from "@convex/_generated/api";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo } from "react";
import {
  useActiveLocalReferenceDate,
  useActiveOperationReferenceNow,
} from "@/components/portal/workspace/usePortalReferenceClock";
import { useTrackedPaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { TravellerAppSummary } from "../../partLines";
import { indianDay, type Opening, type OwnDay } from "./feedbackWords";

const PAGE = 100;
/** Answers are counted by reading them, so counting stops here and says so. */
const MOST_COUNTED = 500;
const NO_DAYS: OwnDay[] = [];

type AppFeedback = FunctionReturnType<typeof api.crm.travelerFeedback.getAppFeedback>;
/** Undefined while it is asked, an Error when the server refuses. */
type Answer<Value> = Error | Value | undefined;

/** Groups by their last day, when at least two of them differ. */
function useOwnDays(jobCardId: string) {
  const { results, status } = useTrackedPaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    { jobCardId },
    { initialNumItems: PAGE }
  );
  if (status === "LoadingFirstPage") {
    return NO_DAYS;
  }
  const days = results.flatMap(
    ({ batchCode, batchReference, travelEndDate, travelStartDate }): OwnDay[] => {
      const day = travelEndDate || travelStartDate;
      return day
        ? [{ day, group: batchCode.trim() || batchReference.trim() || "Unnamed group" }]
        : [];
    }
  );
  return new Set(days.map(({ day }) => day)).size > 1
    ? days.sort((one, other) => one.day.localeCompare(other.day))
    : NO_DAYS;
}

/**
 * Whether travellers can send feedback. A refusal is a value: someone who works on one group may not
 * open or close it, and still reads the answers.
 */
export function useOpening(jobCardId: string) {
  const localDay = useActiveLocalReferenceDate(true);
  const today = indianDay(useActiveOperationReferenceNow(true));
  const ownDays = useOwnDays(jobCardId);
  const asked = useMemo(
    () => ({
      feedback: { args: { jobCardId }, query: api.crm.travelerFeedback.getAppFeedback },
      // The same read as the list of parts beside this one, so it is asked once.
      summary: {
        args: { jobCardId, today: localDay },
        query: api.crm.travellerAppParts.summary,
      },
    }),
    [jobCardId, localDay]
  );
  const answers = useQueries(asked);
  // SAFETY: `useQueries` gives each query's own answer or an Error under the name it was asked by.
  const feedback = answers.feedback as Answer<AppFeedback>;
  // SAFETY: as above, for the query asked under "summary".
  const summary = answers.summary as Answer<TravellerAppSummary>;
  if (feedback instanceof Error) {
    return { opening: null, ownDays };
  }
  if (!(feedback && summary)) {
    return { opening: undefined, ownDays };
  }
  const opening: Opening = {
    ...feedback,
    opensOn: summary instanceof Error ? undefined : summary.feedback.opensOn,
    severalGroups: ownDays.length > 0 || (!(summary instanceof Error) && summary.groups > 1),
    today,
  };
  return { opening, ownDays };
}

/** How many answers came from the app and from links. Undefined until they are counted. */
export function useAnswerCount(jobCardId: string) {
  const { loadMore, results, status } = useTrackedPaginatedQuery(
    api.crm.travelerFeedback.listResponses,
    { jobCardId },
    { initialNumItems: PAGE }
  );
  const enough = results.length >= MOST_COUNTED;
  useEffect(() => {
    if (status === "CanLoadMore" && !enough) {
      loadMore(PAGE);
    }
  }, [enough, loadMore, status]);
  if (status !== "Exhausted" && !enough) {
    return;
  }
  const app = results.filter(({ source }) => source === "app").length;
  return { app, links: results.length - app, more: status !== "Exhausted" };
}

/** The team's own notes about the trip. */
export function useNoteCount(jobCardId: string) {
  const { results, status } = useTrackedPaginatedQuery(
    api.crm.postTourFeedback.list,
    { jobCardId },
    { initialNumItems: PAGE }
  );
  return status === "LoadingFirstPage"
    ? undefined
    : { count: results.length, more: status !== "Exhausted" };
}
