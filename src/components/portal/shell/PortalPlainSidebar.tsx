"use client";

import type { ReactNode } from "react";
import type { PortalNavShortcuts } from "@/components/portal/portalChromeState";
import type { PortalNavArea } from "@/lib/portal/portalNavAreas";
import { PortalConnectLogo } from "./PortalConnectLogo";
import { PortalNavItemRow } from "./PortalNavItemRow";
import { PortalNavViews } from "./PortalNavViews";
import { PortalSidebarSearch } from "./PortalSidebarSearch";

/** Every page in one list, for a person with few of them. */
export function PortalPlainSidebar({
  areas,
  bell,
  dueSoon,
  navShortcuts,
  pathname,
}: {
  areas: PortalNavArea[];
  bell: ReactNode;
  dueSoon: ReactNode;
  navShortcuts?: PortalNavShortcuts;
  pathname: string | null;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 pt-3">
      <div className="mb-3 flex items-center justify-between">
        <PortalConnectLogo className="px-2" size="h-9 w-auto" />
        {bell}
      </div>
      <PortalSidebarSearch compact={false} />
      <nav
        aria-label="Workspace pages"
        className="-mx-1 mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pt-1 pb-4"
      >
        <div className="space-y-0.5">
          {areas.flatMap((area) =>
            area.items.map((item) => (
              <PortalNavItemRow
                item={item}
                key={item.href}
                navShortcuts={navShortcuts}
                pathname={pathname}
              />
            ))
          )}
        </div>
        {dueSoon}
        <PortalNavViews />
      </nav>
    </div>
  );
}
