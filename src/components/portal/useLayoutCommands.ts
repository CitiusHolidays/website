"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { LAYOUT_GONE, type OpenTable } from "@/lib/portal/tableLayout";

/** The saved layouts of the table behind the search window, each as something to choose there. */
export function useLayoutCommands(table: OpenTable) {
  const layouts = useQuery(api.crm.tableLayouts.listForTable, { tableId: table.tableId });
  const toast = usePortalToast();
  return (layouts ?? []).map((layout) => ({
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
  }));
}
