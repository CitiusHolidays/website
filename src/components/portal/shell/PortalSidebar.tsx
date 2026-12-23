"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { PortalNavShortcuts } from "@/components/portal/portalChromeState";
import {
  getPortalNavAreas,
  isPortalNavGroupActive,
  type PortalNavArea,
  type PortalNavGroup,
} from "@/lib/portal/portalNavAreas";
import {
  PORTAL_AREA_PANEL,
  type PortalSidebarForm,
  updatePortalNavPreference,
} from "@/lib/portal/portalNavPersistence";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { PortalNavAreaPanel } from "./PortalNavAreaPanel";
import { PortalNavRail } from "./PortalNavRail";
import { PortalPlainSidebar } from "./PortalPlainSidebar";

interface PortalSidebarNavProps {
  areas: PortalNavArea[];
  bell: ReactNode;
  dueSoon: ReactNode;
  navShortcuts?: PortalNavShortcuts;
  pathname: string | null;
}

function PortalRailSidebar({
  areas,
  bell,
  collapsed,
  dueSoon,
  navShortcuts,
  pathname,
}: PortalSidebarNavProps & { collapsed: boolean }) {
  const panelId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const focusPanelRef = useRef(false);
  // Looking into another area lasts until the page changes; the panel then follows the page again.
  const [browsedAreaId, setBrowsedAreaId] = useState<string | null>(null);
  const [browsedFrom, setBrowsedFrom] = useState(pathname);
  if (browsedFrom !== pathname) {
    setBrowsedFrom(pathname);
    setBrowsedAreaId(null);
  }
  const shownArea =
    areas.find((area) => area.id === browsedAreaId) ??
    areas.find((area) => isPortalNavGroupActive(area, pathname)) ??
    areas.at(0);

  useEffect(() => {
    if (focusPanelRef.current) {
      focusPanelRef.current = false;
      panelRef.current?.querySelector("a")?.focus();
    }
  });

  const selectArea = (areaId: string, byKeyboard: boolean) => {
    focusPanelRef.current = byKeyboard;
    setBrowsedAreaId(areaId);
  };
  const togglePanel = () =>
    updatePortalNavPreference(
      "collapsedPanels",
      collapsed ? new Set() : new Set([PORTAL_AREA_PANEL])
    );

  return (
    <div className="flex min-h-0 flex-1">
      <PortalNavRail
        areas={areas}
        bell={bell}
        collapsed={collapsed}
        navShortcuts={navShortcuts}
        onSelectArea={selectArea}
        onTogglePanel={togglePanel}
        panelId={panelId}
        pathname={pathname}
        shownAreaId={shownArea?.id ?? null}
      />
      {collapsed || !shownArea ? null : (
        <div
          className="min-w-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-5 pb-4"
          id={panelId}
        >
          <PortalNavAreaPanel
            area={shownArea}
            dueSoon={dueSoon}
            navShortcuts={navShortcuts}
            pathname={pathname}
            ref={panelRef}
          />
        </div>
      )}
    </div>
  );
}

/** The desktop sidebar. It paints the canvas colour, so it reads as part of the page ground. */
export function PortalSidebar({
  accountMenu,
  bell,
  dueSoon,
  form,
  navGroups,
  navShortcuts,
  pathname,
}: {
  accountMenu: ReactNode;
  bell: ReactNode;
  dueSoon: ReactNode;
  form: PortalSidebarForm;
  navGroups: PortalNavGroup[];
  navShortcuts?: PortalNavShortcuts;
  pathname: string | null;
}) {
  const nav = { areas: getPortalNavAreas(navGroups), bell, dueSoon, navShortcuts, pathname };
  return (
    <aside
      aria-label="Sidebar"
      className={`fixed inset-y-0 left-0 ${PORTAL_Z.chrome} hidden w-[var(--portal-sidebar-width)] flex-col bg-portal-canvas lg:flex`}
    >
      {form === "plain" ? (
        <PortalPlainSidebar {...nav} />
      ) : (
        <PortalRailSidebar {...nav} collapsed={form === "rail"} />
      )}
      <div className="shrink-0 px-3 py-2">{accountMenu}</div>
    </aside>
  );
}
