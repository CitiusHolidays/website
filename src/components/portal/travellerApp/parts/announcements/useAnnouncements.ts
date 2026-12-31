"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useState } from "react";
import { useTrackedPaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { Audience, Group, Person, Reach } from "./announcementWords";

const GROUPS_PAGE = 100;
const SENT_PAGE = 20;
const SHOWN_AT_ONCE = 10;
/** Above this many groups the question names the whole trip without a number for each. */
const MOST_COUNTED = 4;
const WHOLE = "trip";
const NOTHING = {};

/** The trip's groups. Undefined until all of them are here. */
export function useGroups(jobCardId: string): Group[] | undefined {
  const { loadMore, results, status } = useTrackedPaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    { jobCardId },
    { initialNumItems: GROUPS_PAGE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(GROUPS_PAGE);
    }
  }, [loadMore, status]);
  return status === "Exhausted"
    ? results.map(({ batchCode, batchReference, id }) => ({
        code: batchCode.trim() || batchReference.trim() || "Unnamed group",
        id,
      }))
    : undefined;
}

/** Undefined while it is asked, an Error when the server refuses. */
export type ReachAnswer = Error | Reach | undefined;

/**
 * How many people each of these choices reaches, "" being the whole trip. A refusal comes back as a
 * value: thrown while drawing, as `useQuery` does, it would take the part away with the text in it.
 */
function useReaches(jobCardId: string, choices: readonly string[]) {
  const key = choices.join(" ");
  const asked = useMemo(
    () =>
      Object.fromEntries(
        key.split(" ").map((id) => [
          id || WHOLE,
          {
            args: id ? { jobCardId, travelBatchId: id } : { jobCardId },
            query: api.crm.officeAnnouncements.preview,
          },
        ])
      ),
    [jobCardId, key]
  );
  // SAFETY: every query asked for here is `preview`, and `useQueries` gives its answer or an Error.
  return useQueries(choices.length > 0 ? asked : NOTHING) as Record<string, ReachAnswer>;
}

const NOBODY: Reach = { recipientCount: 0, withAppCount: 0 };

/** The same for the travellers chosen by name. Nothing is asked while nobody is. */
function useChosenReach(jobCardId: string, chosen: Audience["chosen"]): ReachAnswer {
  const key = (chosen ?? []).map(({ travellerId }) => travellerId).join(" ");
  const asked = useMemo(
    () =>
      key
        ? {
            chosen: {
              args: { jobCardId, travellerIds: key.split(" ") },
              query: api.crm.officeAnnouncements.preview,
            },
          }
        : NOTHING,
    [jobCardId, key]
  );
  // SAFETY: as above, `preview` or an Error.
  const answers = useQueries(asked) as Record<string, ReachAnswer>;
  return key ? answers.chosen : NOBODY;
}

const ALL_OF_IT = [""];
const NO_CHOICE: readonly string[] = [];

export function useReach(jobCardId: string, { chosen, group }: Audience): ReachAnswer {
  const groupId = group?.id ?? "";
  const byName = useChosenReach(jobCardId, chosen);
  const whole = groupId ? [groupId] : ALL_OF_IT;
  const byGroup = useReaches(jobCardId, chosen ? NO_CHOICE : whole);
  return chosen ? byName : byGroup[groupId || WHOLE];
}

/** Everyone who can be chosen by name, asked for once that is wanted. */
export function usePeople(jobCardId: string, wanted: boolean) {
  const asked = useMemo(
    () => ({ people: { args: { jobCardId }, query: api.crm.officeAnnouncements.choices } }),
    [jobCardId]
  );
  // SAFETY: the one query asked for here is `choices`, and `useQueries` gives its answer or an Error.
  return useQueries(wanted ? asked : NOTHING).people as Error | Person[] | undefined;
}

export type SentPeople = FunctionReturnType<typeof api.crm.officeAnnouncements.sentTo>;

/** Who a sent announcement went to, asked for when someone opens it. */
export function useRecipients(announcementId: Id<"fieldAnnouncements">) {
  const asked = useMemo(
    () => ({
      sent: { args: { announcementId }, query: api.crm.officeAnnouncements.sentTo },
    }),
    [announcementId]
  );
  // SAFETY: the one query asked for here is `sentTo`, or its Error.
  return useQueries(asked).sent as Error | SentPeople | undefined;
}

/** How many people travel in each group; null until all are known, or when there are too many groups. */
export function useGroupCounts(jobCardId: string, groups: readonly Group[]) {
  const few = groups.length > 1 && groups.length <= MOST_COUNTED ? groups : [];
  const answers = useReaches(
    jobCardId,
    few.map(({ id }) => id)
  );
  const counts = few.flatMap(({ code, id }) => {
    const answer = answers[id];
    return answer && !(answer instanceof Error) ? [{ code, count: answer.recipientCount }] : [];
  });
  return counts.length > 0 && counts.length === few.length ? counts : null;
}

/**
 * What the office sent, newest first. The read holds tour managers' own messages as well, so pages
 * are asked for until there is one more of the office's than is shown, or no more at all.
 */
export function useSentAnnouncements(jobCardId: string) {
  const { loadMore, results, status } = useTrackedPaginatedQuery(
    api.crm.fieldSync.listAnnouncements,
    { jobCardId },
    { initialNumItems: SENT_PAGE }
  );
  const [wanted, setWanted] = useState(SHOWN_AT_ONCE);
  const sent = results.filter(({ fromOffice }) => fromOffice);
  const short = sent.length <= wanted;
  useEffect(() => {
    if (short && status === "CanLoadMore") {
      loadMore(SENT_PAGE);
    }
  }, [loadMore, short, status]);
  return {
    loading: sent.length === 0 && status !== "Exhausted",
    showMore: short ? null : () => setWanted((count) => count + SHOWN_AT_ONCE),
    shown: sent.slice(0, wanted),
    withManagers: results.length > sent.length,
  };
}
