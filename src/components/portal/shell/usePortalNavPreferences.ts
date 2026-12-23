"use client";

import { useSyncExternalStore } from "react";
import {
  getPortalNavPreferencesSnapshot,
  getPortalNavServerSnapshot,
  PORTAL_AREA_PANEL,
  subscribePortalNavPreferences,
} from "@/lib/portal/portalNavPersistence";

export function usePortalNavPreferences() {
  return useSyncExternalStore(
    subscribePortalNavPreferences,
    getPortalNavPreferencesSnapshot,
    getPortalNavServerSnapshot
  );
}

/** Whether the area panel is closed. `drawnClosed` is what the server drew from the cookie. */
export function usePortalPanelCollapsed(drawnClosed: boolean) {
  return useSyncExternalStore(
    subscribePortalNavPreferences,
    () => getPortalNavPreferencesSnapshot().collapsedPanels.has(PORTAL_AREA_PANEL),
    () => drawnClosed
  );
}
