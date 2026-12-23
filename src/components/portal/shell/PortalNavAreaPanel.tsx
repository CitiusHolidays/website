"use client";

import type { ReactNode, RefObject } from "react";
import type { PortalNavShortcuts } from "@/components/portal/portalChromeState";
import type { PortalNavArea } from "@/lib/portal/portalNavAreas";
import { PortalNavItemRow } from "./PortalNavItemRow";
import { PortalNavViews } from "./PortalNavViews";

/** One area's pages, then what is due soon, then pinned and saved views. Used beside the rail and in its flyout. */
export function PortalNavAreaPanel({
  area,
  dueSoon,
  navShortcuts,
  onNavigate,
  pathname,
  ref,
}: {
  area: PortalNavArea;
  /** Left out of the flyout, which is one area's pages at a time. */
  dueSoon?: ReactNode;
  navShortcuts?: PortalNavShortcuts;
  onNavigate?: () => void;
  pathname: string | null;
  ref?: RefObject<HTMLElement | null>;
}) {
  return (
    <nav aria-label={`${area.label} pages`} ref={ref}>
      <p className="px-2.5 pb-2 font-heading font-semibold text-base text-brand-dark">
        {area.label}
      </p>
      <div className="space-y-0.5">
        {area.items.map((item) => (
          <PortalNavItemRow
            item={item}
            key={item.href}
            navShortcuts={navShortcuts}
            onNavigate={onNavigate}
            pathname={pathname}
          />
        ))}
      </div>
      {dueSoon}
      <PortalNavViews canSave={!onNavigate} onNavigate={onNavigate} />
    </nav>
  );
}
