"use client";

import { usePortalToast } from "@/components/portal/PortalToast";
import { LAYOUT_GONE, type OpenTable } from "@/lib/portal/tableLayout";
import { useSavedLayouts } from "./useSavedLayouts";

/** The saved layouts of the table behind the search window, each as something to choose there. */
export function useLayoutCommands(table: OpenTable) {
  const { layouts } = useSavedLayouts(table.tableId);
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
