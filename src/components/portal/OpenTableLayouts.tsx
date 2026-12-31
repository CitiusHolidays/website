"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useEffect } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { LAYOUT_GONE, type OpenTable } from "@/lib/portal/tableLayout";

/** A saved layout of the table behind the search window, as one of its commands. */
export interface LayoutCommand {
  id: string;
  name: string;
  run: () => void;
  sharedRole: string | null;
}

/** Reads the layouts of the table on the page while the search window is open. It draws nothing. */
export function OpenTableLayouts({
  onLayouts,
  table,
}: {
  onLayouts: (layouts: LayoutCommand[]) => void;
  table: OpenTable;
}) {
  const layouts = useQuery(api.crm.tableLayouts.listForTable, { tableId: table.tableId });
  const toast = usePortalToast();
  useEffect(() => {
    onLayouts(
      (layouts ?? []).map((layout) => ({
        id: layout.id,
        name: layout.name,
        run: () => {
          if (table.apply(layout)) {
            toast.success(`${layout.name} is on`);
          } else {
            toast.error(LAYOUT_GONE);
          }
        },
        sharedRole: layout.sharedRole,
      }))
    );
  }, [layouts, onLayouts, table, toast]);
  return null;
}
