"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ComponentProps, type MouseEvent, type ReactNode, useState } from "react";
import PortalNavLinkPending from "@/components/portal/PortalNavLinkPending";
import { PortalNavWorkIndicator, usePortalNavWork } from "@/components/portal/PortalNavWork";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import type { PortalNavShortcuts } from "@/components/portal/portalChromeState";
import { Button } from "@/components/ui/application-button";
import { getPortalPerformanceTarget } from "@/lib/portal/navigationPerformance";
import { isPortalNavGroupActive, type PortalNavArea } from "@/lib/portal/portalNavAreas";
import { PortalConnectLogo } from "./PortalConnectLogo";
import { PortalMenuLink } from "./PortalMenuLink";
import { PortalNavAreaIcon } from "./PortalNavAreaIcon";
import { PortalNavAreaPanel } from "./PortalNavAreaPanel";
import { PortalSidebarSearch } from "./PortalSidebarSearch";
import {
  markPortalNavigationTarget,
  preloadPortalNavigationGroup,
  preloadPortalNavigationTarget,
} from "./portalNavIntent";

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

interface AreaProps {
  area: PortalNavArea;
  current: boolean;
  /** The panel beside the rail lists this area's pages. */
  shown: boolean;
}

/** An area with one page is a link to it. */
function AreaLink({ area, current, onSelect, shown }: AreaProps & { onSelect: () => void }) {
  const { startVisit } = usePortalNavWork();
  const [{ href, label }] = area.items;
  const handleNavigate = () => {
    markPortalNavigationTarget(href);
    startVisit(href);
  };
  return (
    <PortalMenuLink
      aria-current={current ? "page" : undefined}
      className={areaClass({ current, shown })}
      href={href}
      onClick={onSelect}
      onFocus={preloadPortalNavigationTarget}
      onMouseEnter={preloadPortalNavigationTarget}
      onNavigate={handleNavigate}
      onTouchStart={preloadPortalNavigationTarget}
    >
      <AreaFace area={area} />
      <span className="absolute top-2 left-3">
        <PortalNavLinkPending label={label} performanceTarget={getPortalPerformanceTarget(href)} />
      </span>
    </PortalMenuLink>
  );
}

/** With the panel closed, an area opens its pages in a flyout beside the rail. */
function AreaFlyout({
  area,
  current,
  navShortcuts,
  onOpenChange,
  open,
  pathname,
  preload,
}: Omit<AreaProps, "shown"> & {
  navShortcuts?: PortalNavShortcuts;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  pathname: string | null;
  preload: () => void;
}) {
  const close = () => onOpenChange(false);
  const renderTrigger = (props: ComponentProps<typeof Button>) => (
    <Button
      {...props}
      aria-current={current ? "true" : undefined}
      className={areaClass({ current, shown: open })}
      data-area={area.id}
      onFocus={preload}
      onMouseEnter={preload}
      onTouchStart={preload}
      type="button"
    >
      <AreaFace area={area} />
    </Button>
  );
  return (
    <PortalPopover
      align="left"
      aria-label={`${area.label} menu`}
      className="portal-shell-surface w-[var(--portal-nav-panel-width)]"
      contentClassName="max-h-[var(--available-height)] overflow-y-auto overscroll-contain p-2 pt-3"
      focusFirst
      onOpenChange={onOpenChange}
      open={open}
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
  /** `byKeyboard` asks for focus to follow into the panel, which sits after the rail. */
  onSelectArea: (id: string, byKeyboard: boolean) => void;
  onTogglePanel: () => void;
  panelId: string;
  pathname: string | null;
  shownAreaId: string | null;
}) {
  const router = useRouter();
  const [flyoutAreaId, setFlyoutAreaId] = useState<string | null>(null);
  const toggleLabel = collapsed ? "Show page list" : "Hide page list";
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  const renderArea = (area: PortalNavArea) => {
    const current = isPortalNavGroupActive(area, pathname);
    const shown = !collapsed && area.id === shownAreaId;
    const preload = () => preloadPortalNavigationGroup(area, router.prefetch);
    const select = () => onSelectArea(area.id, false);
    if (area.items.length === 1) {
      return <AreaLink area={area} current={current} onSelect={select} shown={shown} />;
    }
    if (collapsed) {
      const handleOpenChange = (open: boolean) =>
        setFlyoutAreaId((openId) => {
          if (open) {
            return area.id;
          }
          return openId === area.id ? null : openId;
        });
      return (
        <AreaFlyout
          area={area}
          current={current}
          navShortcuts={navShortcuts}
          onOpenChange={handleOpenChange}
          open={flyoutAreaId === area.id}
          pathname={pathname}
          preload={preload}
        />
      );
    }
    const handleSelect = (event: MouseEvent<HTMLButtonElement>) =>
      onSelectArea(area.id, event.detail === 0);
    return (
      <Button
        aria-controls={panelId}
        aria-current={current ? "true" : undefined}
        aria-expanded={shown}
        className={areaClass({ current, shown })}
        data-area={area.id}
        onClick={handleSelect}
        onFocus={preload}
        onMouseEnter={preload}
        onTouchStart={preload}
        type="button"
      >
        <AreaFace area={area} />
      </Button>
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
