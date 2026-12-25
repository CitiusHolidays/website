"use client";

import { ChevronRight, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ComponentProps, type ReactNode, type RefObject, useRef, useState } from "react";
import PortalNavLinkPending from "@/components/portal/PortalNavLinkPending";
import { PortalNavWorkIndicator, usePortalNavWork } from "@/components/portal/PortalNavWork";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import type { PortalNavShortcuts } from "@/components/portal/portalChromeState";
import { Button } from "@/components/ui/application-button";
import { usedKeyboardLast } from "@/lib/portal/inputMode";
import { getPortalPerformanceTarget } from "@/lib/portal/navigationPerformance";
import {
  isPortalNavGroupActive,
  isPortalNavItemActive,
  type PortalNavArea,
} from "@/lib/portal/portalNavAreas";
import { PortalConnectLogo } from "./PortalConnectLogo";
import { PortalMenuLink } from "./PortalMenuLink";
import { PortalNavAreaIcon } from "./PortalNavAreaIcon";
import { PortalNavAreaPanel } from "./PortalNavAreaPanel";
import { PortalSidebarSearch } from "./PortalSidebarSearch";
import { markPortalNavigationTarget, preloadPortalNavigationGroup } from "./portalNavIntent";

function areaClass({ current, shown }: { current: boolean; shown: boolean }) {
  const base =
    "portal-press relative flex min-h-[3.25rem] w-full flex-col items-center justify-center gap-1 rounded-lg px-0.5 text-xs leading-4 transition-colors";
  if (current) {
    return `${base} bg-portal-accent-soft font-semibold text-citius-blue`;
  }
  return `${base} font-medium hover:bg-brand-dark/5 hover:text-brand-dark ${
    shown ? "bg-brand-dark/5 text-brand-dark" : "text-brand-muted"
  }`;
}

function AreaFace({ area }: { area: PortalNavArea }) {
  return (
    <>
      <PortalNavAreaIcon areaId={area.id} />
      <span className="max-w-full truncate">{area.label}</span>
      <span className="absolute top-2 right-3">
        <PortalNavWorkIndicator hrefs={area.items.map((item) => item.href)} showCount={false} />
      </span>
    </>
  );
}

interface AreaLinkProps {
  area: PortalNavArea;
  onOpen: () => void;
  pathname: string | null;
  ref?: RefObject<HTMLAnchorElement | null>;
  /** The list beside the rail, or the flyout, holds this area's pages. */
  shown: boolean;
}

/** An area opens its first page. Pointing at it is intent to open any of them, so all start loading. */
function AreaLink({ area, onOpen, pathname, ref, shown }: AreaLinkProps) {
  const router = useRouter();
  const { startVisit } = usePortalNavWork();
  const [{ href, label }] = area.items;
  const current = isPortalNavGroupActive(area, pathname);
  const onFirstPage = isPortalNavItemActive(href, pathname);
  const preload = () => preloadPortalNavigationGroup(area, router.prefetch);
  // Runs only when the page opens here: not for a new tab, nor while unsaved work holds the click.
  const handleNavigate = () => {
    markPortalNavigationTarget(href);
    startVisit(href);
    onOpen();
  };
  return (
    <PortalMenuLink
      aria-current={onFirstPage ? "page" : current || undefined}
      className={areaClass({ current, shown })}
      href={href}
      onFocus={preload}
      onMouseEnter={preload}
      onNavigate={handleNavigate}
      onTouchStart={preload}
      ref={ref}
      waitsForIntent={area.items.length > 1}
    >
      <AreaFace area={area} />
      <span className="absolute top-2 left-3">
        <PortalNavLinkPending label={label} performanceTarget={getPortalPerformanceTarget(href)} />
      </span>
    </PortalMenuLink>
  );
}

/**
 * With the page list hidden, a click on an area also shows its pages in a flyout, which leaves focus
 * to the new page. A keyboard gets a button after the link instead, seen only while it has focus: it
 * opens the same flyout, moves into it and opens no page. It stands in the corner above the name and
 * beside the icon, so both stay readable.
 */
function AreaWithFlyout({
  area,
  navShortcuts,
  onOpen,
  pathname,
}: Omit<AreaLinkProps, "ref" | "shown"> & { navShortcuts?: PortalNavShortcuts }) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [openedBy, setOpenedBy] = useState<"button" | "link" | null>(null);
  const open = openedBy !== null;
  const close = () => setOpenedBy(null);
  const handleOpen = () => {
    onOpen();
    setOpenedBy(usedKeyboardLast() ? null : "link");
  };
  const handleOpenChange = (nextOpen: boolean) => setOpenedBy(nextOpen ? "button" : null);
  const renderTrigger = (props: ComponentProps<typeof Button>) => (
    <Button
      {...props}
      aria-label={`Show ${area.label} pages`}
      className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:end-0 focus-visible:bottom-8 focus-visible:grid focus-visible:size-5 focus-visible:place-items-center focus-visible:rounded-md focus-visible:bg-portal-panel focus-visible:text-brand-dark"
      type="button"
    >
      <ChevronRight aria-hidden="true" size={16} />
    </Button>
  );
  return (
    <>
      <AreaLink area={area} onOpen={handleOpen} pathname={pathname} ref={linkRef} shown={open} />
      <PortalPopover
        align="left"
        anchor={linkRef}
        aria-label={`${area.label} menu`}
        className="portal-shell-surface w-[var(--portal-nav-panel-width)]"
        contentClassName="max-h-[var(--available-height)] overflow-y-auto overscroll-contain p-2 pt-3"
        focusFirst={openedBy === "button"}
        onOpenChange={handleOpenChange}
        open={open}
        returnFocus="from-inside"
        side="right"
        sideOffset={8}
        trigger={renderTrigger}
        withBackdrop={false}
      >
        <PortalNavAreaPanel
          area={area}
          navShortcuts={navShortcuts}
          onNavigate={close}
          pathname={pathname}
        />
      </PortalPopover>
    </>
  );
}

/** The 76px icon rail: search, notifications, one entry per area, and the panel's switch. */
export function PortalNavRail({
  areas,
  bell,
  collapsed,
  navShortcuts,
  onSelectArea,
  onTogglePanel,
  panelId,
  pathname,
  shownAreaId,
}: {
  areas: PortalNavArea[];
  bell: ReactNode;
  collapsed: boolean;
  navShortcuts?: PortalNavShortcuts;
  onSelectArea: (id: string) => void;
  onTogglePanel: () => void;
  panelId: string;
  pathname: string | null;
  shownAreaId: string | null;
}) {
  const toggleLabel = collapsed ? "Show page list" : "Hide page list";
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  const renderArea = (area: PortalNavArea) => {
    const select = () => onSelectArea(area.id);
    if (collapsed && area.items.length > 1) {
      return (
        <AreaWithFlyout
          area={area}
          navShortcuts={navShortcuts}
          onOpen={select}
          pathname={pathname}
        />
      );
    }
    return (
      <AreaLink
        area={area}
        onOpen={select}
        pathname={pathname}
        shown={!collapsed && area.id === shownAreaId}
      />
    );
  };

  return (
    <div className="flex w-[var(--portal-rail-width)] shrink-0 flex-col items-center pt-4">
      <PortalConnectLogo className="mb-4" size="h-auto w-[3.75rem]" />
      <PortalSidebarSearch compact />
      <div className="mt-2">{bell}</div>
      <nav
        aria-label="Workspace areas"
        className="mt-2 min-h-0 w-full flex-1 overflow-y-auto overscroll-contain px-1 py-1 [scrollbar-width:none]"
      >
        <ul className="space-y-1">
          {areas.map((area) => (
            <li key={area.id}>{renderArea(area)}</li>
          ))}
        </ul>
      </nav>
      <PortalTooltip content={toggleLabel}>
        <Button
          aria-controls={collapsed ? undefined : panelId}
          aria-expanded={!collapsed}
          aria-label={toggleLabel}
          className="portal-press mt-1 grid size-11 place-items-center rounded-lg text-brand-muted transition-colors hover:bg-brand-dark/5 hover:text-brand-dark"
          onClick={onTogglePanel}
          type="button"
        >
          <ToggleIcon aria-hidden="true" size={18} strokeWidth={1.75} />
        </Button>
      </PortalTooltip>
    </div>
  );
}
