"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth, useQuery } from "convex/react";
import { useEffect } from "react";
import { ConvexClientProvider } from "@/components/providers/ConvexClientProvider";
import { writeHeaderPortalAccess } from "./headerPortalAccessStore";

function PortalAccessProbe() {
  const { isAuthenticated } = useConvexAuth();
  const portalAccess = useQuery(api.crm.staff.getMyPortalAccess, isAuthenticated ? {} : "skip");
  const allowed = Boolean(portalAccess?.allowed);

  useEffect(() => {
    writeHeaderPortalAccess(allowed);
  }, [allowed]);

  useEffect(() => () => writeHeaderPortalAccess(false), []);

  return null;
}

/**
 * Loaded only after Better Auth reports a signed-in visitor. It owns the Convex connection that
 * answers whether to show the Staff Workspace link, so public pages stay free of the Convex client
 * for everyone else. Access itself is still enforced by the Staff Workspace on the server.
 */
export default function HeaderPortalAccess() {
  return (
    <ConvexClientProvider>
      <PortalAccessProbe />
    </ConvexClientProvider>
  );
}
