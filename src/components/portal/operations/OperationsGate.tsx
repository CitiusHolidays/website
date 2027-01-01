"use client";

import type { ReactNode } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PortalPageMessage } from "@/components/portal/PortalPageMessage";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { hasPermission } from "@/lib/portal/permissions";

/** The area asks the server for trips at once, so somebody without the right to see them stops here. */
export function OperationsGate({ children }: { children: ReactNode }) {
  const access = usePortalServerAccess();
  return hasPermission(access, PORTAL_PERMISSIONS.VIEW_TRAVELLERS) ? (
    children
  ) : (
    <PortalPageMessage
      body="Your staff role does not include this page."
      heading="h1"
      title="You do not have access to this page"
    />
  );
}
