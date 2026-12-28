import { fromAny } from "@total-typescript/shoehorn";
import type { FunctionReference } from "convex/server";
import type { Value } from "convex/values";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";

export interface FlowQueryWatch {
  localQueryResult: () => Value | undefined;
  onUpdate: (listener: () => void) => () => void;
}

export interface PaginatedWatchOptions {
  initialNumItems: number;
}

interface PaginatedPageResult {
  continueCursor: string;
  isDone: boolean;
  page: Value[];
}

/**
 * Shared Convex `watchPaginatedQuery` implementation for both the in-memory backend client
 * (Tier 1) and the loopback browser client (Tier 2).
 */
export function createPaginatedWatch(
  createWatch: (
    reference: FunctionReference<"query">,
    args: Record<string, Value>
  ) => FlowQueryWatch,
  reference: FunctionReference<"query">,
  args: Record<string, Value> = {},
  options: PaginatedWatchOptions = { initialNumItems: 25 }
) {
  const listeners = new Set<() => void>();
  const pages: Value[][] = [];
  let nextCursor: string | null = null;
  let isDone = false;
  let loadingFirst = true;
  let loadingMore = false;
  let unsubscribes: Array<() => void> = [];
  let pageCounter = 0;

  function notify() {
    const listening = Array.from(listeners);
    for (const listener of listening) {
      listener();
    }
  }

  function subscribePage(cursor: string | null, numItems: number, pageIndex: number) {
    pageCounter += 1;
    const watch = createWatch(reference, {
      ...args,
      paginationOpts: {
        cursor,
        id: pageCounter,
        numItems,
      },
    });
    const sync = () => {
      let result: Value | undefined;
      try {
        result = watch.localQueryResult();
      } catch {
        return;
      }
      if (!(result && isRuntimeObject(result) && !Array.isArray(result))) {
        return;
      }
      const paginated = fromAny<PaginatedPageResult, typeof result>(result);
      pages[pageIndex] = Array.isArray(paginated.page) ? paginated.page : [];
      if (pageIndex === pages.length - 1) {
        isDone = Boolean(paginated.isDone);
        nextCursor = isRuntimeString(paginated.continueCursor) ? paginated.continueCursor : null;
      }
      loadingFirst = false;
      loadingMore = false;
      notify();
    };
    const unsub = watch.onUpdate(sync);
    unsubscribes.push(unsub);
    sync();
  }

  const loadMore = (numItems: number) => {
    if (isDone || loadingFirst || loadingMore || !nextCursor) {
      return;
    }
    loadingMore = true;
    notify();
    subscribePage(nextCursor, numItems, pages.length);
  };

  return {
    localQueryResult: () => {
      const results = pages.flat();
      let status: "CanLoadMore" | "Exhausted" | "LoadingFirstPage" | "LoadingMore" = "Exhausted";
      if (loadingFirst) {
        status = "LoadingFirstPage";
      } else if (loadingMore) {
        status = "LoadingMore";
      } else if (!isDone) {
        status = "CanLoadMore";
      }
      return { loadMore, results, status };
    },
    onUpdate: (listener: () => void) => {
      const firstSubscriber = listeners.size === 0;
      listeners.add(listener);
      if (firstSubscriber && unsubscribes.length === 0) {
        subscribePage(null, options.initialNumItems, 0);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          for (const unsub of unsubscribes) {
            unsub();
          }
          unsubscribes = [];
        }
      };
    },
  };
}
