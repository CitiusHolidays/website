"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/application-button";

const ROWS_PER_LOAD = 30;

/**
 * Loads the next records of a list and says how many there are, since they may stand in a closed
 * list or below the screen. Some loads bring nothing this person can see; those carry on by
 * themselves, so every press ends in more records or in the end of the list.
 */
export function MoreRows({
  status,
  loadMore,
  loaded,
  noun: [one, many],
  label = "Load more",
}: {
  status: string;
  loadMore: (count: number) => void;
  /** How many records are loaded. */
  loaded: number;
  /** What one record and several are called. */
  noun: readonly [one: string, many: string];
  label?: string;
}) {
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  const isLoading = status === "LoadingMore";
  const hasMore = status === "CanLoadMore" || isLoading;
  const foundNothing = status === "CanLoadMore" && pressedAt === loaded;
  useEffect(() => {
    if (foundNothing) {
      loadMore(ROWS_PER_LOAD);
    }
  }, [foundNothing, loadMore]);
  const more = () => {
    setPressedAt(loaded);
    loadMore(ROWS_PER_LOAD);
  };
  // A list that never had more needs no count.
  if (!hasMore && pressedAt === null) {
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
