interface IdentifiedRow {
  id: unknown;
}

export function shouldResetLoadedPage(
  previousRowIds: readonly string[] | null,
  nextRowIds: readonly string[]
): boolean {
  if (previousRowIds === null) {
    return false;
  }
  return !(
    nextRowIds.length >= previousRowIds.length &&
    previousRowIds.every((id, index) => nextRowIds[index] === id)
  );
}

export function mergeFocusedRow<Row extends IdentifiedRow, FocusedRow extends IdentifiedRow = Row>(
  rows: readonly Row[] | undefined,
  focused: FocusedRow | null | undefined
): Array<Row | FocusedRow> | undefined {
  if (!rows) {
    return focused ? [focused] : undefined;
  }

  const merged = focused ? [focused, ...rows] : [...rows];
  const seen = new Set<unknown>();
  return merged.filter((row) => {
    if (seen.has(row.id)) {
      return false;
    }
    seen.add(row.id);
    return true;
  });
}

/** Row ids as loaded, and in the order the table's sort puts them. */
export interface LoadedRowOrder {
  loaded: readonly string[];
  shown: readonly string[];
}

/**
 * The page (from 0) to show after the loaded rows change. It stays only when every row up to the end of
 * that page kept its place; otherwise rows moved between pages, so the list starts again. `advance` is
 * for a press on Next at the end of a full last page: the new rows open the page after it.
 */
export function pageAfterRowsChange({
  advance,
  keepsPage = false,
  next,
  pageIndex,
  pageSize,
  previous,
}: {
  advance: boolean;
  /** The rows were added by themselves: a sorted page may change, but stays the page it is. */
  keepsPage?: boolean;
  next: LoadedRowOrder;
  pageIndex: number;
  pageSize: number;
  previous: LoadedRowOrder | null;
}): number {
  const seen = previous?.shown.slice(0, (pageIndex + 1) * pageSize) ?? null;
  if (
    shouldResetLoadedPage(previous?.loaded ?? null, next.loaded) ||
    (!keepsPage && shouldResetLoadedPage(seen, next.shown))
  ) {
    return 0;
  }
  const grew = previous !== null && next.loaded.length > previous.loaded.length;
  const lastPageIndex = Math.max(0, Math.ceil(next.loaded.length / pageSize) - 1);
  return Math.min(advance && grew ? pageIndex + 1 : pageIndex, lastPageIndex);
}
