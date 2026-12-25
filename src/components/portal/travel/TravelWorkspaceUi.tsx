"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/application-button";

const ROWS_PER_LOAD = 30;

interface LoadedPage {
  loadMore: (count: number) => void;
  results: readonly unknown[];
  status: string;
}

/**
 * Loads the next records of a list and says how many there are, since they may stand in a closed
 * list or below the screen. Some loads bring nothing this person can see; those carry on by
 * themselves, so every press ends in more records or in the end of the list.
 */
function useMoreRows(page: LoadedPage) {
  const { loadMore, status } = page;
  const loaded = page.results.length;
  /** How many there were at a press that has not found any yet. */
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  const [wasPressed, setWasPressed] = useState(false);
  const isLoading = status === "LoadingMore";
  const hasMore = status === "CanLoadMore" || isLoading;
  if (pressedAt !== null && (!hasMore || loaded > pressedAt)) {
    setPressedAt(null);
  }
  const foundNothing = status === "CanLoadMore" && pressedAt !== null && loaded <= pressedAt;
  useEffect(() => {
    if (foundNothing) {
      loadMore(ROWS_PER_LOAD);
    }
  }, [foundNothing, loadMore]);
  const more = () => {
    setPressedAt(loaded);
    setWasPressed(true);
    loadMore(ROWS_PER_LOAD);
  };
  return { hasMore, isLoading, loaded, more, wasPressed };
}

/** The button that loads the next records of a list, with how many there are. */
export function MoreRows({
  page,
  noun: [one, many],
  label = "Load more",
}: {
  /** The answer of `usePaginatedQuery`. */
  page: LoadedPage;
  /** What one record and several are called. */
  noun: readonly [one: string, many: string];
  label?: string;
}) {
  const { hasMore, isLoading, loaded, more, wasPressed } = useMoreRows(page);
  // A list that never had more needs no count.
  if (!(hasMore || wasPressed)) {
    return null;
  }
  const action = isLoading ? "Loading more…" : label;
  const amount = `${loaded} ${loaded === 1 ? one : many} loaded`;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3">
      {hasMore ? (
        <Button
          className="portal-quiet-btn -ml-[0.6rem]"
          disabled={isLoading}
          onClick={more}
          type="button"
        >
          {action}
        </Button>
      ) : null}
      <p
        aria-live="polite"
        className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums"
        role="status"
      >
        {hasMore ? `${amount} so far` : `All ${amount}`}
      </p>
    </div>
  );
}
