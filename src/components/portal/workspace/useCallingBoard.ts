import { api } from "@convex/_generated/api";
import { CALLING_BOARD_MAX_ASSIGNMENTS } from "@convex/crm/callingBoardPolicy";
import { useState } from "react";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { useRowsDuringSearch } from "./useRowsDuringSearch";

const ROWS_PER_LOAD = 100;
const NO_TRAVELLERS: (typeof api.crm.callingBoard.forTourManagers)["_returnType"] = {
  complete: true,
  rows: [],
  totals: { docsPending: 0, onboarded: 0, total: 0 },
};

/**
 * Travellers and figures for the Tour Managers listed on screen. Undefined means "not known yet":
 * the list or its travellers are still loading. It subscribes only on the Tour Managers
 * page.
 */
export function useCallingBoard({
  allowed,
  canFetch,
  tourManagers,
  view,
}: {
  allowed: boolean | undefined;
  canFetch: boolean | undefined;
  tourManagers: readonly { id?: string; jobCardId?: null | string }[] | undefined;
  view: string;
}) {
  const shouldLoad = Boolean(canFetch && allowed && view === "tour-managers");
  const [requested, setRequested] = useState({ rowLimit: ROWS_PER_LOAD, scope: "" });
  const assigned = (tourManagers ?? []).flatMap((row) => (row.id && row.jobCardId ? [row.id] : []));
  const assignmentIds = assigned.slice(0, CALLING_BOARD_MAX_ASSIGNMENTS);
  const scope = assignmentIds.join(" ");
  const rowLimit = requested.scope === scope ? requested.rowLimit : ROWS_PER_LOAD;
  const active = shouldLoad && assignmentIds.length > 0;
  const answer = useQuery(
    api.crm.callingBoard.forTourManagers,
    active ? { assignmentIds, rowLimit } : "skip"
  );
  // Asking for more rows is a new subscription; the rows on screen stay until it answers.
  const shown = useRowsDuringSearch({
    request: rowLimit,
    rows: answer && [answer],
    scope: active ? scope : null,
  });

  if (!(shouldLoad && tourManagers)) {
    return;
  }
  const board = active ? shown.rows?.[0] : NO_TRAVELLERS;
  if (!board) {
    return;
  }
  return {
    ...board,
    canLoadMore: board.rows.length < board.totals.total,
    everyTourManagerCounted: assigned.length === assignmentIds.length,
    isLoadingMore: shown.updating,
    loadMore: () => setRequested({ rowLimit: rowLimit + ROWS_PER_LOAD, scope }),
  };
}

export type CallingBoard = NonNullable<ReturnType<typeof useCallingBoard>>;
