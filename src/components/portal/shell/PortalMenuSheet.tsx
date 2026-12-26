"use client";

import { Bell, ChevronRight, ExternalLink, LogOut, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type RefObject, useEffect, useEffectEvent, useRef } from "react";
import { PortalAccountAvatar } from "@/components/portal/PortalAccountAvatar";
import { PortalNavWorkIndicator } from "@/components/portal/PortalNavWork";
import { type PortalNavShortcuts, usePortalChrome } from "@/components/portal/portalChromeState";
import { Button } from "@/components/ui/application-button";
import { Dialog as BaseDialog } from "@/components/ui/foundation/base";
import {
  getPortalNavAreas,
  isPortalNavGroupActive,
  isPortalNavItemActive,
  type PortalNavArea,
  type PortalNavGroup,
  usesPlainSidebar,
} from "@/lib/portal/portalNavAreas";
import { updatePortalNavPreference } from "@/lib/portal/portalNavPersistence";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import type { PortalAccount } from "./PortalAccountMenu";
import { PortalMenuLink } from "./PortalMenuLink";
import { PortalNavAreaIcon } from "./PortalNavAreaIcon";
import { PortalNavDueSoon } from "./PortalNavDueSoon";
import { PortalNavItemRow } from "./PortalNavItemRow";
import { PortalNavViews } from "./PortalNavViews";
import { preloadPortalNavigationGroup } from "./portalNavIntent";
import { portalSignOut } from "./portalSignOut";
import { usePortalNavPreferences } from "./usePortalNavPreferences";

const ROW_LAYOUT =
  "portal-press flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition-colors";
const ROW_CLASS = `${ROW_LAYOUT} font-normal text-brand-muted hover:bg-brand-dark/5 hover:text-brand-dark`;
const CURRENT_ROW_CLASS = `${ROW_LAYOUT} bg-portal-accent-soft font-semibold text-citius-blue`;

const NOTIFICATIONS_HREF = "/portal/activity";

/** Chrome's close request: Android's Back gesture. Other browsers do not have it. */
interface CloseWatcherLike {
  destroy: () => void;
  onclose: (() => void) | null;
}

function useBackCloses(open: boolean, onClose: () => void) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    // SAFETY: CloseWatcher is not in every browser, so it is read as possibly absent.
    const { CloseWatcher } = window as { CloseWatcher?: new () => CloseWatcherLike };
    if (!(open && CloseWatcher)) {
      return;
    }
    const watcher = new CloseWatcher();
    watcher.onclose = () => close();
    return () => watcher.destroy();
  }, [open]);
}

/**
 * The page's own heading takes focus once it is ready; until then the content area holds it. A quick
 * tap can choose a page before focus has left the button that opened the sheet.
 */
function focusContent(opener: HTMLElement | null) {
  const { activeElement } = document;
  const nothingElse =
    activeElement === null || activeElement === document.body || activeElement === opener;
  if (nothingElse || activeElement.closest(".portal-menu-sheet")) {
    document.getElementById("portal-main")?.focus({ preventScroll: true });
  }
}

interface SheetNavProps {
  navShortcuts?: PortalNavShortcuts;
  onNavigate: () => void;
  pathname: string | null;
}

/** An area with several pages opens in place. The area of the current page starts open. */
function SheetArea({ area, ...nav }: SheetNavProps & { area: PortalNavArea }) {
  const router = useRouter();
  const { expandedGroups } = usePortalNavPreferences();
  const rows = area.items.map((item) => <PortalNavItemRow item={item} key={item.href} {...nav} />);
  if (area.items.length === 1) {
    return rows;
  }
  const expanded = expandedGroups.has(area.id) || isPortalNavGroupActive(area, nav.pathname);
  const preload = () => preloadPortalNavigationGroup(area, router.prefetch);
  const toggle = () => {
    const next = new Set(expandedGroups);
    if (!next.delete(area.id)) {
      preload();
      next.add(area.id);
    }
    updatePortalNavPreference("expandedGroups", next);
  };
  return (
    <div>
      <Button
        aria-expanded={expanded}
        className={ROW_CLASS}
        onClick={toggle}
        onTouchStart={preload}
        type="button"
      >
        <PortalNavAreaIcon areaId={area.id} />
        <span className="flex-1">{area.label}</span>
        {expanded ? null : (
          <PortalNavWorkIndicator hrefs={area.items.map((item) => item.href)} showCount={false} />
        )}
        <ChevronRight
          aria-hidden="true"
          className={`me-0.5 transition-transform duration-150 ease-[var(--portal-ease-out)] ${expanded ? "rotate-90" : ""}`}
          size={16}
        />
      </Button>
      {expanded ? <div className="ps-5">{rows}</div> : null}
    </div>
  );
}

/** The pages without Notifications, which has its own row with the unread count above them. */
function pagesBelowNotifications(navGroups: PortalNavGroup[]) {
  return getPortalNavAreas(navGroups)
    .map((area) => ({
      ...area,
      items: area.items.filter((item) => item.href !== NOTIFICATIONS_HREF),
    }))
    .filter((area) => area.items.length > 0);
}

function SheetPages({ navGroups, ...nav }: SheetNavProps & { navGroups: PortalNavGroup[] }) {
  const areas = pagesBelowNotifications(navGroups);
  return (
    <nav aria-label="Workspace">
      {usesPlainSidebar(navGroups)
        ? areas.flatMap((area) =>
            area.items.map((item) => <PortalNavItemRow item={item} key={item.href} {...nav} />)
          )
        : areas.map((area) => <SheetArea area={area} key={area.id} {...nav} />)}
    </nav>
  );
}

function SheetAccount({ account }: { account: PortalAccount }) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-brand-border border-t px-4 pt-2">
      <PortalAccountAvatar image={account.image} name={account.name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-brand-dark text-sm">{account.name}</span>
        <span className="line-clamp-2 text-brand-muted text-xs">{account.roleLabel}</span>
      </span>
      <Button
        className="portal-press flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 font-semibold text-brand-muted text-sm transition-colors hover:bg-brand-dark/5 hover:text-brand-dark"
        onClick={portalSignOut}
        type="button"
      >
        <LogOut aria-hidden="true" size={16} />
        Sign out
      </Button>
    </div>
  );
}

/** Everything the desktop sidebar holds, as a sheet from the bottom edge. */
export function PortalMenuSheet({
  account,
  navGroups,
  navShortcuts,
  onOpenChange,
  open,
  pathname,
  showsDueSoon,
  triggerRef,
  unreadCount,
}: {
  account: PortalAccount;
  navGroups: PortalNavGroup[];
  navShortcuts?: PortalNavShortcuts;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  pathname: string | null;
  showsDueSoon: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  unreadCount: number;
}) {
  const { commandSearch, quickAction } = usePortalChrome();
  const choseContentRef = useRef(false);
  const runWhenClosedRef = useRef<(() => void) | null>(null);
  const onNotifications = isPortalNavItemActive(NOTIFICATIONS_HREF, pathname);
  const close = () => onOpenChange(false);
  useBackCloses(open, close);

  /** Closes and, once the sheet is gone, runs `next`. */
  const closeThen = (next: () => void) => {
    runWhenClosedRef.current = next;
    close();
  };
  const closeOnContent = () => {
    choseContentRef.current = true;
    closeThen(() => focusContent(triggerRef.current));
  };
  const openSearch = () => {
    if (commandSearch) {
      // The sheet gives the focus back to More first; closing the search returns it there.
      closeThen(() => setTimeout(commandSearch.open, 0));
    }
  };
  const runQuickAction = () => {
    if (quickAction) {
      closeThen(quickAction.run);
    }
  };
  // Search and forms open from More and give focus back to it when they close. The dialog can ask
  // more than once while it closes, so the answer stands until the sheet opens again.
  const finalFocus = () => (choseContentRef.current ? false : triggerRef.current);
  useEffect(() => {
    if (open) {
      choseContentRef.current = false;
    }
  }, [open]);
  const handleOpenChangeComplete = (isOpen: boolean) => {
    if (!isOpen) {
      runWhenClosedRef.current?.();
      runWhenClosedRef.current = null;
    }
  };

  return (
    <BaseDialog.Root
      onOpenChange={onOpenChange}
      onOpenChangeComplete={handleOpenChangeComplete}
      open={open}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop
          className={`portal-menu-scrim motion-reduce-spatial fixed inset-0 ${PORTAL_Z.mobileBackdrop} bg-[var(--portal-scrim)]`}
        />
        <BaseDialog.Popup
          aria-label="Menu"
          className={`portal-shell portal-menu-sheet motion-reduce-spatial ${PORTAL_Z.mobileDrawer}`}
          finalFocus={finalFocus}
        >
          <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
            <Button
              {...commandSearch?.intent}
              className="portal-press flex min-h-11 flex-1 items-center gap-2 rounded-lg border border-portal-control bg-portal-panel px-3 font-normal text-base text-brand-muted disabled:opacity-100"
              disabled={!commandSearch}
              onClick={openSearch}
              type="button"
            >
              <Search aria-hidden="true" size={18} strokeWidth={1.75} />
              Search
            </Button>
            <BaseDialog.Close
              render={
                <Button
                  aria-label="Close menu"
                  className="portal-press grid size-11 shrink-0 place-items-center rounded-lg text-brand-muted transition-colors hover:bg-brand-dark/5 hover:text-brand-dark"
                  type="button"
                />
              }
            >
              <X aria-hidden="true" size={20} />
            </BaseDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
            {quickAction ? (
              <Button
                className="portal-press mb-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-citius-blue px-3 font-semibold text-sm text-white transition-colors hover:bg-citius-blue/90"
                onClick={runQuickAction}
                type="button"
              >
                <Plus aria-hidden="true" size={16} />
                {quickAction.label}
              </Button>
            ) : null}
            <PortalMenuLink
              aria-current={onNotifications ? "page" : undefined}
              className={onNotifications ? CURRENT_ROW_CLASS : ROW_CLASS}
              href={NOTIFICATIONS_HREF}
              onClick={closeOnContent}
            >
              <Bell aria-hidden="true" className="shrink-0" size={20} strokeWidth={1.75} />
              <span className="flex-1">Notifications</span>
              {unreadCount > 0 ? (
                <span className="font-medium text-brand-dark tabular-nums">
                  {unreadCount} unread
                </span>
              ) : null}
            </PortalMenuLink>
            <SheetPages
              navGroups={navGroups}
              navShortcuts={navShortcuts}
              onNavigate={closeOnContent}
              pathname={pathname}
            />
            {showsDueSoon ? <PortalNavDueSoon onNavigate={closeOnContent} roomy /> : null}
            <PortalNavViews canSave={false} onNavigate={closeOnContent} showAll />
            <Link className={`${ROW_CLASS} mt-5`} href="/" prefetch={false}>
              <ExternalLink aria-hidden="true" className="shrink-0" size={18} strokeWidth={1.75} />
              Back to site
            </Link>
          </div>
          <SheetAccount account={account} />
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
