"use client";

import { createContext, type Dispatch, type SetStateAction, use, useLayoutEffect } from "react";
import type { PortalPaginationControl } from "@/lib/portal/portalRouteManifest";

export interface PortalFilterActionsValue {
  clearAllFilters?: () => void;
  /** The page can load more records, so an empty filtered list is not the last word. */
  moreToLoad?: boolean;
  /** The page's own list, for the main table to page through. */
  pagination?: PortalPaginationControl;
  /** The rows in view belong to the previous search, so they must not be acted on in bulk. */
  rowsUpdating?: boolean;
  setTablesPaging?: Dispatch<SetStateAction<number>>;
  /** How many tables on screen page through the list themselves; the page then draws no control. */
  tablesPaging?: number;
}

export const PortalFilterActionsContext = createContext<PortalFilterActionsValue>({});

export function usePortalFilterActions(): PortalFilterActionsValue {
  return use(PortalFilterActionsContext);
}

/** A page's main table holds the page's one paging control for as long as it is on screen. */
export function useMainTablePaging(main: boolean) {
  const { setTablesPaging } = usePortalFilterActions();
  useLayoutEffect(() => {
    if (!(main && setTablesPaging)) {
      return;
    }
    setTablesPaging((count) => count + 1);
    return () => setTablesPaging((count) => count - 1);
  }, [main, setTablesPaging]);
}
