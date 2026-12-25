export type CursorPaginationStatus =
  | "CanLoadMore"
  | "Exhausted"
  | "LoadingFirstPage"
  | "LoadingMore";

/**
 * Whether a list goes on reading by itself. A list with too few rows does so a few times. One with no
 * row at all does so until it has one or has reached its end: the pages read so far can hold only
 * records that this person may not see, and "nothing to show" would not be true.
 */
export function shouldContinueCursorPage(input: {
  automaticLoads: number;
  loadedCount: number;
  maxAutomaticLoads: number;
  status: CursorPaginationStatus;
  targetCount: number;
}) {
  return (
    input.status === "CanLoadMore" &&
    input.loadedCount < input.targetCount &&
    (input.loadedCount === 0 || input.automaticLoads < input.maxAutomaticLoads)
  );
}
