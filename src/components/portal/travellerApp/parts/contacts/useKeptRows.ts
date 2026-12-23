"use client";

import { useState } from "react";

export interface KeptRow<Row> {
  /** The server no longer sends it. Its place is kept, for whoever is still writing in it. */
  gone: boolean;
  row: Row;
}

function keep<Row extends { id: string }>(
  before: readonly KeptRow<Row>[],
  rows: readonly Row[]
): KeptRow<Row>[] {
  const ids = new Set(rows.map(({ id }) => id));
  const kept = rows.map((row) => ({ gone: false, row }));
  for (const [index, { row }] of before.entries()) {
    if (!ids.has(row.id)) {
      kept.splice(index, 0, { gone: true, row });
    }
  }
  return kept;
}

/**
 * The rows of a list, with the ones that disappeared since it was opened still in their place. A row
 * someone else removes must not take away a form that is open in it, nor may a list that is read
 * again (`rows` undefined). Null until the rows are first there.
 */
export function useKeptRows<Row extends { id: string }>(rows: readonly Row[] | undefined) {
  const [state, setState] = useState(() => (rows ? { kept: keep([], rows), rows } : null));
  if (!rows) {
    return state?.kept ?? null;
  }
  if (
    state &&
    state.rows.length === rows.length &&
    rows.every((row, index) => row === state.rows[index])
  ) {
    return state.kept;
  }
  const next = { kept: keep(state?.kept ?? [], rows), rows };
  setState(next);
  return next.kept;
}
