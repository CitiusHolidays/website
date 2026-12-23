import { api } from "@convex/_generated/api";
import { useEffect, useRef, useState } from "react";
import { shouldContinueCursorPage } from "@/lib/portal/cursorPagination";
import { useTrackedPaginatedQuery as usePaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";

/** The list's own limit on pages that load without being asked for. */
const MAX_AUTOMATIC_LOADS = 2;

export type QueryListArgs = Omit<(typeof api.crm.queries.listPage)["_args"], "paginationOpts">;

/**
 * One column's pages. The server leaves out Queries the viewer may not see after it has cut a page,
 * and stops a page after reading a set number, so a page can hold fewer cards than asked for. Reading
 * goes on by itself until the page is full, as the list does, and no longer than the list does.
 */
export function useColumnPages(args: QueryListArgs | null, pageSize: number) {
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.queries.listPage,
    args ?? "skip",
    { initialNumItems: pageSize }
  );
  const signature = JSON.stringify(args);
  const [wanted, setWanted] = useState({ count: pageSize, signature });
  const targetCount = wanted.signature === signature ? wanted.count : pageSize;
  const automatic = useRef({ count: 0, signature });

  useEffect(() => {
    const automaticLoads = automatic.current.signature === signature ? automatic.current.count : 0;
    if (
      shouldContinueCursorPage({
        automaticLoads,
        loadedCount: results.length,
        maxAutomaticLoads: MAX_AUTOMATIC_LOADS,
        status,
        targetCount,
      })
    ) {
      automatic.current = { count: automaticLoads + 1, signature };
      loadMore(pageSize);
    }
  }, [loadMore, pageSize, results.length, signature, status, targetCount]);

  return {
    canLoadMore: status === "CanLoadMore",
    isLoadingMore: status === "LoadingMore",
    loadMore: () => {
      automatic.current = { count: 0, signature };
      setWanted({ count: results.length + pageSize, signature });
      loadMore(pageSize);
    },
    rows:
      status === "LoadingFirstPage" || (status === "LoadingMore" && results.length === 0)
        ? undefined
        : results,
  };
}
