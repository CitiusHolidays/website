"use client";

import { Menu } from "lucide-react";
import type { RefObject } from "react";
import PortalNavIcon from "@/components/portal/PortalNavIcon";
import PortalNavLinkPending from "@/components/portal/PortalNavLinkPending";
import { PortalNavWorkIndicator, usePortalNavWork } from "@/components/portal/PortalNavWork";
import { Button } from "@/components/ui/application-button";
import { getPortalPerformanceTarget } from "@/lib/portal/navigationPerformance";
import { isPortalNavItemActive, type PortalNavItem } from "@/lib/portal/portalNavAreas";
import { getBarLabel } from "@/lib/portal/portalNavPresentation";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { PortalMenuLink } from "./PortalMenuLink";
import { markPortalNavigationTarget, preloadPortalNavigationTarget } from "./portalNavIntent";
import { useTouchKeyboardOpen } from "./usePortalViewport";

function slotClass(current: boolean) {
  return `relative flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-xs leading-4 ${
    current
      ? "bg-portal-accent-soft font-semibold text-citius-blue"
      : "font-medium text-brand-muted"
  }`;
}

function BarLink({
  current,
  item,
  unreadCount,
}: {
  current: boolean;
  item: PortalNavItem;
  unreadCount: number;
}) {
  const { startVisit } = usePortalNavWork();
  const unread = item.href === "/portal/activity" ? unreadCount : 0;
  const shownUnread = unread > 99 ? "99+" : String(unread);
  const handleNavigate = () => {
    markPortalNavigationTarget(item.href);
    startVisit(item.href);
  };
  return (
    <PortalMenuLink
      aria-current={current ? "page" : undefined}
      className={slotClass(current)}
      href={item.href}
      onFocus={preloadPortalNavigationTarget}
      onNavigate={handleNavigate}
      onTouchStart={preloadPortalNavigationTarget}
    >
      <PortalNavIcon href={item.href} />
      <span className="max-w-full truncate">{getBarLabel(item)}</span>
      <span className="absolute top-0.5 left-1/2 ps-1.5 leading-4">
        {unread > 0 ? (
          <span className="ps-2 tabular-nums">
            {shownUnread}
            <span className="sr-only"> unread</span>
          </span>
        ) : (
          <PortalNavWorkIndicator hrefs={[item.href]} showCount={false} />
        )}
      </span>
      <span className="absolute top-2 left-3">
        <PortalNavLinkPending
          label={item.label}
          performanceTarget={getPortalPerformanceTarget(item.href)}
        />
      </span>
    </PortalMenuLink>
  );
}

/**
 * The phone's main navigation, below 1024px: up to four pages, and More for the whole menu. It sits
 * under the record drawer and every dialog, and leaves while the on-screen keyboard is open.
 */
export function PortalBottomBar({
  items,
  menuOpen,
  moreRef,
  onOpenMenu,
  pathname,
  unreadCount,
}: {
  items: PortalNavItem[];
  menuOpen: boolean;
  moreRef: RefObject<HTMLButtonElement | null>;
  onOpenMenu: () => void;
  pathname: string | null;
  unreadCount: number;
}) {
  const keyboardOpen = useTouchKeyboardOpen();
  if (keyboardOpen) {
    return null;
  }
  const currentHref = items.find((item) => isPortalNavItemActive(item.href, pathname))?.href;
  return (
    <nav
      aria-label="Main pages"
      className={`portal-bottom-bar ${PORTAL_Z.chrome} border-brand-border border-t bg-portal-canvas lg:hidden print:hidden`}
    >
      <div className="mx-auto flex h-full max-w-xl items-center gap-1 px-1">
        {items.map((item) => (
          <BarLink
            current={item.href === currentHref}
            item={item}
            key={item.href}
            unreadCount={unreadCount}
          />
        ))}
        <Button
          aria-expanded={menuOpen}
          aria-haspopup="dialog"
          className={slotClass(!currentHref)}
          data-current={currentHref ? undefined : "true"}
          onClick={onOpenMenu}
          ref={moreRef}
          type="button"
        >
          <Menu aria-hidden="true" size={18} strokeWidth={1.75} />
          <span>
            More
            {currentHref ? null : <span className="sr-only">, holds the current page</span>}
          </span>
        </Button>
      </div>
    </nav>
  );
}
