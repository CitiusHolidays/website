"use client";

import { WifiOff } from "lucide-react";
import { useOffline } from "@/components/portal/travellerApp/useOffline";

/** Said on the page and in an open panel, because nothing is saved or loaded until then. */
export function OfflineNotice() {
  return useOffline() ? (
    <p className="ops-notice" role="alert">
      <WifiOff aria-hidden="true" className="mt-0.5 shrink-0" size={18} />
      You are offline. What you see may be old, and nothing is saved until the connection is back.
    </p>
  ) : null;
}
