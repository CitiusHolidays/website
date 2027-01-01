"use client";

import { createElement } from "react";
import { useLatePart } from "@/lib/useLatePart";

// The Convex client and the portal-access query load only after Better Auth reports a signed-in
// visitor, so public pages ship without them for everyone else.
const loadPortalAccess = () => import("./HeaderPortalAccess").then((module) => module.default);

/** Until it is here nobody sees the Staff Workspace link, which is shown only once the server says so. */
export function HeaderPortalAccess() {
  const { part } = useLatePart("the header's Staff Workspace check", loadPortalAccess);
  return part ? createElement(part) : null;
}
