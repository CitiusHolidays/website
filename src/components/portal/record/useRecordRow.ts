import { type Key, useState } from "react";

interface IdentifiedRow {
  id: Key;
}

/** The row as the page's list already holds it. */
export function listedRow<Row extends IdentifiedRow>(
  rows: readonly (Row | null | undefined)[] | null | undefined,
  id: string
): Row | undefined {
  return rows?.find((row) => String(row?.id) === id) ?? undefined;
}

export function rowIds(rows: readonly IdentifiedRow[] | undefined): readonly string[] {
  return (rows ?? []).map((row) => String(row.id));
}

/**
 * Keeps the last row while the next one loads. A decision or a filter can take a row out of the list
 * under the open record, which then reads the record by itself.
 */
export function useSteadyRow<Row>(row: Row | null | undefined): Row | null | undefined {
  const [last, setLast] = useState(row);
  if (row !== undefined && row !== last) {
    setLast(row);
  }
  return row === undefined ? last : row;
}
