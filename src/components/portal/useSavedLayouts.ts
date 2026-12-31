"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth } from "convex/react";
import { useMemo } from "react";
import { optionalRead, useOptionalRead } from "@/lib/portal/optionalConvexRead";

/**
 * The layouts saved for a table. The page can do without them, so a refused read never takes the page
 * away. `missing`: they cannot be read now.
 */
export function useSavedLayouts(tableId: string) {
  const { isAuthenticated } = useConvexAuth();
  const read = useMemo(
    () => optionalRead(api.crm.tableLayouts.listForTable, { tableId }),
    [tableId]
  );
  const { data: layouts, failed } = useOptionalRead(read, isAuthenticated);
  return { layouts, missing: failed || !isAuthenticated };
}
