"use client";

import dynamic from "next/dynamic";

// The not-found page's code is sent with every portal page, so what it draws around its message is not.
const PortalNavigationPalette = dynamic(
  () => import("@/components/portal/PortalNavigationPalette")
);

/** Search for the page shown at an unknown address. */
export function PortalNotFoundPalette() {
  return <PortalNavigationPalette>{null}</PortalNavigationPalette>;
}
