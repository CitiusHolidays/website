const NUMBER = new Intl.NumberFormat("en-IN");

/**
 * How much of a list is on screen, in one line. `total` is only ever a number the server counted;
 * without one the line says how many rows have loaded so far.
 */
export function listAmount({
  count,
  partial,
  total = null,
  wholeList,
}: {
  count: number | null;
  partial: boolean;
  total?: number | null;
  /** For a list that reads itself to the end: still at it, or stopped at its limit. */
  wholeList?: "limited" | "loading";
}) {
  if (count === null) {
    return null;
  }
  const shown = NUMBER.format(count);
  if (wholeList === "loading") {
    return `${shown} so far, still loading`;
  }
  if (wholeList === "limited") {
    return `First ${shown} loaded, there are more`;
  }
  if (!partial) {
    return `${shown} ${count === 1 ? "record" : "records"}`;
  }
  return total !== null && total >= count
    ? `${shown} of ${NUMBER.format(total)} loaded`
    : `${shown} loaded so far`;
}
