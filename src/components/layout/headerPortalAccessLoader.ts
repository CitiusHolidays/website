"use client";

import dynamic from "next/dynamic";

// The Convex client and the portal-access query load only after Better Auth reports a signed-in
// visitor, so public pages ship without them for everyone else.
export const HeaderPortalAccess = dynamic(() => import("./HeaderPortalAccess"), { ssr: false });
