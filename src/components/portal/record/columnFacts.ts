import type { ReactNode } from "react";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { RecordFact } from "./RecordSection";

/**
 * Facts of an open record, read from its list's own columns: the same names and words as in the row,
 * and only the columns this person may see. Ids that are not among the columns are left out.
 */
export function columnFacts<Row>(
  columns: readonly PortalGridColumn<Row>[],
  row: Row,
  ids: readonly string[],
  { values = {}, wide = [] }: { values?: Record<string, ReactNode>; wide?: readonly string[] } = {}
): RecordFact[] {
  const wideIds = new Set(wide);
  const byId = new Map(columns.map((column) => [column.id, column]));
  return ids.flatMap((id) => {
    const column = byId.get(id);
    return column
      ? [
          {
            id,
            label: column.label,
            value: values[id] ?? column.render(row),
            wide: wideIds.has(id),
          },
        ]
      : [];
  });
}
