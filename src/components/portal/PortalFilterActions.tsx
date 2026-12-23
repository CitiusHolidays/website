"use client";

import { type ReactNode, useState } from "react";
import type { PortalPaginationControl } from "@/lib/portal/portalRouteManifest";
import { PortalFilterActionsContext } from "./portalFilterActionsState";

export function PortalFilterActionsProvider({
  children,
  clearAllFilters,
  pagination,
  moreToLoad,
  rowsUpdating = false,
}: {
  children: ReactNode;
  clearAllFilters: () => void;
  moreToLoad?: boolean;
  pagination?: PortalPaginationControl;
  rowsUpdating?: boolean;
}) {
  // While the next rows load there are still more to come.
  const pageHasMore = Boolean(pagination?.canLoadMore || pagination?.isLoadingMore);
  const [tablesPaging, setTablesPaging] = useState(0);
  return (
    <PortalFilterActionsContext
      value={{
        clearAllFilters,
        moreToLoad: moreToLoad ?? pageHasMore,
        pagination,
        rowsUpdating,
        setTablesPaging,
        tablesPaging,
      }}
    >
      {children}
    </PortalFilterActionsContext>
  );
}
