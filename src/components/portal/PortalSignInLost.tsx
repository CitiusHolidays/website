"use client";

import { useConvexAuth } from "convex/react";
import { Button } from "@/components/ui/application-button";
import { PORTAL_Z } from "@/lib/portal/zIndex";

/**
 * The sign-in can end under an open page: signed out in another tab, or a session that ran out. A lost
 * network is not that: the renewal waits for it (`patientToken`). What is on screen stays and no longer follows the records, so the page says so. Loading it again signs in or
 * asks for the sign-in; it waits for a press, so nothing half typed is lost.
 */
export function PortalSignInLost() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  if (isAuthenticated || isLoading) {
    return null;
  }
  return (
    <div
      className={`sticky top-[calc(var(--portal-chrome-height)+0.5rem)] ${PORTAL_Z.toolbar} mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700 text-sm lg:top-4`}
      role="alert"
    >
      <p>You are no longer signed in here, so this page has stopped updating and cannot save.</p>
      <Button onClick={() => window.location.reload()} type="button" variant="outline">
        Reload page
      </Button>
    </div>
  );
}
