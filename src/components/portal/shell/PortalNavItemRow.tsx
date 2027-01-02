"use client";

import { ChevronDown } from "lucide-react";
import PortalNavIcon from "@/components/portal/PortalNavIcon";
import PortalNavLinkPending from "@/components/portal/PortalNavLinkPending";
import { PortalNavWorkIndicator, usePortalNavWork } from "@/components/portal/PortalNavWork";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import type { PortalNavShortcut, PortalNavShortcuts } from "@/components/portal/portalChromeState";
import { Button } from "@/components/ui/application-button";
import { getPortalPerformanceTarget } from "@/lib/portal/navigationPerformance";
import { isPortalNavItemActive, type PortalNavItem } from "@/lib/portal/portalNavAreas";
import { updatePortalNavPreference } from "@/lib/portal/portalNavPersistence";
import { PortalMenuLink } from "./PortalMenuLink";
import { markPortalNavigationTarget, preloadPortalNavigationTarget } from "./portalNavIntent";
import { usePortalNavPreferences } from "./usePortalNavPreferences";

function PortalNavShortcutList({
  item,
  onNavigate,
  shortcuts,
}: {
  item: PortalNavItem;
  onNavigate?: () => void;
  shortcuts: PortalNavShortcut[];
}) {
  const visibleShortcuts = shortcuts.slice(0, 3);
  const hiddenShortcutCount = Math.max(0, shortcuts.length - visibleShortcuts.length);
  return (
    <div className="ms-[1.1875rem] mt-0.5 space-y-0.5 border-brand-border border-s ps-2">
      {visibleShortcuts.map((shortcut) => (
        <PortalTooltip content={shortcut.label} key={shortcut.id}>
          <PortalMenuLink
            className="portal-press block min-h-9 pointer-coarse:min-h-11 content-center rounded-lg px-2 py-1.5 text-brand-muted text-xs leading-snug hover:bg-brand-dark/5 hover:text-brand-dark"
            href={shortcut.href}
            onClick={onNavigate}
          >
            <span className="line-clamp-2">{shortcut.label}</span>
          </PortalMenuLink>
        </PortalTooltip>
      ))}
      <PortalMenuLink
        className="portal-press block min-h-9 pointer-coarse:min-h-11 content-center rounded-lg px-2 font-semibold text-citius-blue text-xs hover:text-brand-dark"
        href={item.href}
        onClick={onNavigate}
      >
        {hiddenShortcutCount > 0 ? `Show all (${shortcuts.length})` : "View all"}
      </PortalMenuLink>
    </div>
  );
}

/** Keeps the usual height of an open list while it loads, so the pages below do not jump. */
function PortalNavShortcutPlaceholder() {
  return (
    <div
      aria-hidden="true"
      className="ms-[1.1875rem] mt-0.5 h-[11.0625rem] space-y-[1.9rem] border-brand-border border-s ps-4 pt-4"
    >
      <div className="h-3 w-32 rounded bg-brand-dark/5" />
      <div className="h-3 w-36 rounded bg-brand-dark/5" />
      <div className="h-3 w-32 rounded bg-brand-dark/5" />
    </div>
  );
}

/** One page: its icon, name, work count and new-activity dot, and its latest records on request. */
export function PortalNavItemRow({
  item,
  navShortcuts,
  onNavigate,
  pathname,
}: {
  item: PortalNavItem;
  navShortcuts?: PortalNavShortcuts;
  onNavigate?: () => void;
  pathname: string | null;
}) {
  const { expandedShortcuts } = usePortalNavPreferences();
  const { startVisit } = usePortalNavWork();
  const active = isPortalNavItemActive(item.href, pathname);
  const shortcuts = item.shortcutKey ? (navShortcuts?.[item.shortcutKey] ?? []) : [];
  const hasShortcuts = shortcuts.length > 0;
  const shortcutsExpanded = expandedShortcuts.has(item.href);

  const handleNavigate = () => {
    markPortalNavigationTarget(item.href);
    startVisit(item.href);
  };
  const toggleShortcuts = () => {
    const next = new Set(expandedShortcuts);
    if (!next.delete(item.href)) {
      next.add(item.href);
    }
    updatePortalNavPreference("expandedShortcuts", next);
  };

  return (
    <div>
      <div className="flex items-stretch gap-0.5">
        <PortalMenuLink
          aria-current={active ? "page" : undefined}
          className={`portal-nav-link relative flex min-h-11 min-w-0 flex-1 items-center rounded-lg px-3 py-2 text-sm transition-colors lg:min-h-9 lg:px-2.5 lg:py-1.5 ${
            active
              ? "bg-portal-accent-soft font-semibold text-citius-blue"
              : "text-brand-muted hover:bg-brand-dark/5 hover:text-brand-dark"
          }`}
          href={item.href}
          onClick={onNavigate}
          onFocus={preloadPortalNavigationTarget}
          onMouseEnter={preloadPortalNavigationTarget}
          onNavigate={handleNavigate}
          onTouchStart={preloadPortalNavigationTarget}
        >
          <PortalNavIcon href={item.href} />
          <span className="wrap-break-word min-w-0 flex-1 ps-2.5" data-nav-label="">
            {item.label}
          </span>
          <PortalNavWorkIndicator hrefs={[item.href]} />
          <PortalNavLinkPending
            label={item.label}
            performanceTarget={getPortalPerformanceTarget(item.href)}
          />
        </PortalMenuLink>
        {hasShortcuts ? (
          <Button
            aria-expanded={shortcutsExpanded}
            aria-label={
              shortcutsExpanded ? `Hide latest ${item.label}` : `Show latest ${item.label}`
            }
            className="grid min-h-11 pointer-coarse:min-h-11 min-w-11 pointer-coarse:min-w-11 place-items-center rounded-lg text-brand-muted transition-colors hover:bg-brand-dark/5 hover:text-brand-dark lg:min-h-9 lg:min-w-8"
            onClick={toggleShortcuts}
            type="button"
          >
            <ChevronDown
              aria-hidden="true"
              className={`transition-transform duration-150 ease-[var(--portal-ease-out)] ${shortcutsExpanded ? "rotate-180" : ""}`}
              size={16}
            />
          </Button>
        ) : null}
      </div>
      {item.shortcutKey && !navShortcuts && shortcutsExpanded ? (
        <PortalNavShortcutPlaceholder />
      ) : null}
      {hasShortcuts && shortcutsExpanded ? (
        <PortalNavShortcutList item={item} onNavigate={onNavigate} shortcuts={shortcuts} />
      ) : null}
    </div>
  );
}
