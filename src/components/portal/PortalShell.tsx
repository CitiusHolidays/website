"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth, useMutation } from "convex/react";
import { useReducedMotion } from "motion/react";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { PortalAccessProvider } from "@/components/portal/PortalAccessContext";
import { PortalChromeProvider } from "@/components/portal/PortalChromeContext";
import { PortalConfirmProvider } from "@/components/portal/PortalConfirmDialog";
import { PortalContentPanel } from "@/components/portal/PortalContentPanel";
import { PortalLoadingAnnouncement } from "@/components/portal/PortalLoadingAnnouncement";
import { PortalNavWorkProvider } from "@/components/portal/PortalNavWork";
import { PortalSignInLost } from "@/components/portal/PortalSignInLost";
import { PortalToastProvider } from "@/components/portal/PortalToast";
import { PortalTooltipGroup } from "@/components/portal/PortalTooltip";
import { usePaymentReviewOpen } from "@/components/portal/paymentReview/usePaymentReviewOpen";
import type { PortalNavShortcuts } from "@/components/portal/portalChromeState";
import {
  type NotificationItem,
  notificationBellSummary,
} from "@/components/portal/shell/notificationBellSummary";
import { type PortalAccount, PortalAccountMenu } from "@/components/portal/shell/PortalAccountMenu";
import { PortalBottomBar } from "@/components/portal/shell/PortalBottomBar";
import { PortalConnectLogo } from "@/components/portal/shell/PortalConnectLogo";
import { PortalMenuSheet } from "@/components/portal/shell/PortalMenuSheet";
import { PortalNavDueSoon } from "@/components/portal/shell/PortalNavDueSoon";
import { PortalNotificationsMenu } from "@/components/portal/shell/PortalNotificationsMenu";
import { PortalSidebar } from "@/components/portal/shell/PortalSidebar";
import { PortalPhoneSearch } from "@/components/portal/shell/PortalSidebarSearch";
import { useDueSoonOccasions } from "@/components/portal/shell/useDueSoon";
import { usePortalLinkPrefetch } from "@/components/portal/shell/usePortalLinkPrefetch";
import { usePortalPanelCollapsed } from "@/components/portal/shell/usePortalNavPreferences";
import { usePortalScrollPosition } from "@/components/portal/shell/usePortalScrollPosition";
import { useDesktopFrame } from "@/components/portal/shell/usePortalViewport";
import { trackPortalInputMode } from "@/lib/portal/inputMode";
import {
  getPortalPerformanceTarget,
  markPortalNavigationRouteReady,
} from "@/lib/portal/navigationPerformance";
import { recordHrefFor } from "@/lib/portal/notificationPaths";
import { optionalRead, useOptionalRead } from "@/lib/portal/optionalConvexRead";
import { leavePageFor } from "@/lib/portal/pageLeave";
import { canAccessPage, getAccessibleNavGroups } from "@/lib/portal/permissions";
import { type PortalNavGroup, usesPlainSidebar } from "@/lib/portal/portalNavAreas";
import { mayHaveDueSoon } from "@/lib/portal/portalNavDueSoon";
import { type PortalSidebarForm, rememberPortalSidebar } from "@/lib/portal/portalNavPersistence";
import { getCompactRoleLabel, getMobileQuickNavigation } from "@/lib/portal/portalNavPresentation";
import { PORTAL_Z } from "@/lib/portal/zIndex";

// What the shell reads for itself. The page inside it stays when one of these fails.
const BOOTH_ACCESS = optionalRead(api.eventPhotoBooth.getMyAccess, {});
const BELL = optionalRead(api.crm.activity.notificationBellState, { limit: 8 });
const NAV_SHORTCUTS = optionalRead(api.crm.navShortcuts.list, {});

const ignoreAsyncError = (): void => undefined;

interface PortalAccess {
  allowed?: boolean;
  email?: string;
  name?: string;
  permissions?: string[];
  roles?: string[];
  staffId?: string;
}

interface PortalUser {
  email?: string | null;
  image?: string | null;
  name?: string | null;
}

interface PortalShellProps {
  access: PortalAccess;
  children: ReactNode;
  /** The sidebar this browser drew last, from its cookie. */
  rememberedSidebar?: PortalSidebarForm;
  user?: PortalUser | null;
}

/** The phone header and the sidebar each have a bell; one menu is open at a time. */
type ShellMenu = "phone-bell" | "sidebar-account" | "sidebar-bell";

function portalAccount(access: PortalAccess, user?: PortalUser | null): PortalAccount {
  const roles = access.roles ? access.roles.filter(Boolean) : [];
  return {
    compactRoleLabel: getCompactRoleLabel(roles),
    email: access.email || user?.email,
    image: user?.image,
    name: access.name || user?.name || "Staff",
    roleLabel: roles.join(" / ") || "Staff",
  };
}

function sidebarForm(navGroups: PortalNavGroup[], collapsed: boolean): PortalSidebarForm {
  if (usesPlainSidebar(navGroups)) {
    return "plain";
  }
  return collapsed ? "rail" : "panel";
}

export default function PortalShell({
  access,
  children,
  rememberedSidebar = "panel",
  user,
}: PortalShellProps) {
  const shouldReduceMotion = useReducedMotion();
  const pathname = usePathname();
  usePortalScrollPosition();
  usePortalLinkPrefetch();
  const router = useRouter();
  // The page the menu sheet was opened on. Any other page, such as after Back, closes it.
  const [menuPage, setMenuPage] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<ShellMenu | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const desktop = useDesktopFrame();
  const { isAuthenticated } = useConvexAuth();
  const portalQueriesEnabled = Boolean(isAuthenticated && access.allowed);
  const { data: eventPhotoBooth } = useOptionalRead(BOOTH_ACCESS, portalQueriesEnabled);
  const paymentReview = usePaymentReviewOpen(
    portalQueriesEnabled && canAccessPage(access, "payment-review")
  );
  const { data: notificationBellState, failed: bellFailed } = useOptionalRead(
    BELL,
    portalQueriesEnabled
  );
  // SAFETY: the Convex query validator and PortalNavShortcuts mirror the same nav-shortcut response contract.
  const navShortcuts = useOptionalRead(NAV_SHORTCUTS, portalQueriesEnabled).data as
    | PortalNavShortcuts
    | undefined;
  const markNotificationRead = useMutation(api.crm.activity.markNotificationRead);
  // SAFETY: getAccessibleNavGroups returns only the portal navigation descriptors consumed by PortalNav.
  const navGroups = getAccessibleNavGroups(
    { ...access, paymentReview },
    eventPhotoBooth
  ) as PortalNavGroup[];
  const form = sidebarForm(navGroups, usePortalPanelCollapsed(rememberedSidebar === "rail"));
  const barItems = getMobileQuickNavigation(navGroups);
  const page = pathname ?? "";
  useDueSoonOccasions(page);
  const menuOpen = menuPage === page && !desktop;
  const showsDueSoon = portalQueriesEnabled && mayHaveDueSoon(access);
  const account = portalAccount(access, user);
  const notificationSummary = notificationBellSummary(notificationBellState);

  useEffect(() => {
    const target = getPortalPerformanceTarget(pathname ?? "");
    if (target) {
      markPortalNavigationRouteReady(target);
    }
  }, [pathname]);

  useEffect(trackPortalInputMode, []);

  // Written whenever it differs from what the server drew, a change of role included.
  useEffect(() => {
    rememberPortalSidebar(form);
  }, [form]);

  const notificationHref = (item: NotificationItem) =>
    recordHrefFor({ ...item, title: item.title ?? "" }, access);
  const handleNotificationClick = (item: NotificationItem) => {
    markNotificationRead({ notificationId: item.id }).catch(ignoreAsyncError);
    setOpenMenu(null);
    const href = notificationHref(item);
    if (href) {
      leavePageFor(href, () => router.push(href));
    }
  };
  const setMenuOpen = (open: boolean) => setMenuPage(open ? page : null);
  const openMenuSheet = () => setMenuOpen(true);
  const menuState = (menu: ShellMenu) => ({
    onOpenChange: (open: boolean) =>
      setOpenMenu((current) => {
        if (open) {
          return menu;
        }
        return current === menu ? null : current;
      }),
    open: openMenu === menu,
  });
  const bell = {
    failed: bellFailed,
    hrefOf: notificationHref,
    loading: notificationBellState === undefined && !bellFailed,
    onActivate: handleNotificationClick,
    shouldReduceMotion,
    summary: notificationSummary,
  };

  return (
    <PortalAccessProvider access={{ ...access, eventPhotoBooth, paymentReview }}>
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PortalChromeProvider navShortcuts={navShortcuts}>
            <PortalNavWorkProvider allowed={access.allowed}>
              <PortalTooltipGroup>
                <div
                  className="portal-shell relative flow-root min-h-screen overflow-x-clip bg-portal-canvas text-brand-dark"
                  data-sidebar={form}
                >
                  <PortalLoadingAnnouncement />
                  <a
                    className={`sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 ${PORTAL_Z.skipLinkFocus} focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:font-semibold focus:text-citius-blue focus:text-sm focus:shadow-portal`}
                    href="#portal-main"
                  >
                    Skip to main content
                  </a>
                  <header
                    className={`sticky top-0 ${PORTAL_Z.chrome} flex h-[var(--portal-chrome-height)] items-center justify-between gap-2 border-brand-border border-b bg-portal-canvas px-3 sm:px-4 lg:hidden`}
                  >
                    <PortalConnectLogo className="min-h-11" size="h-8 w-auto" />
                    <div className="flex shrink-0 items-center gap-1">
                      <PortalPhoneSearch />
                      {barItems.some((item) => item.href === "/portal/activity") ? null : (
                        <PortalNotificationsMenu
                          {...bell}
                          {...menuState("phone-bell")}
                          placement="phone"
                        />
                      )}
                    </div>
                  </header>

                  <PortalSidebar
                    accountMenu={
                      <PortalAccountMenu
                        {...menuState("sidebar-account")}
                        account={account}
                        variant={form === "rail" ? "avatar" : "row"}
                      />
                    }
                    bell={
                      <PortalNotificationsMenu
                        {...bell}
                        {...menuState("sidebar-bell")}
                        placement={form === "plain" ? "plain" : "rail"}
                      />
                    }
                    dueSoon={desktop && showsDueSoon ? <PortalNavDueSoon /> : null}
                    form={form}
                    navGroups={navGroups}
                    navShortcuts={navShortcuts}
                    pathname={pathname}
                  />
                  <PortalMenuSheet
                    account={account}
                    navGroups={navGroups}
                    navShortcuts={navShortcuts}
                    onOpenChange={setMenuOpen}
                    open={menuOpen}
                    pathname={pathname}
                    showsDueSoon={showsDueSoon}
                    triggerRef={moreRef}
                    unreadCount={notificationSummary.unreadCount}
                  />
                  <PortalContentPanel>
                    <PortalSignInLost />
                    {children}
                  </PortalContentPanel>
                  <PortalBottomBar
                    items={barItems}
                    menuOpen={menuOpen}
                    moreRef={moreRef}
                    onOpenMenu={openMenuSheet}
                    pathname={pathname}
                    unreadCount={notificationSummary.unreadCount}
                  />
                </div>
              </PortalTooltipGroup>
            </PortalNavWorkProvider>
          </PortalChromeProvider>
        </PortalConfirmProvider>
      </PortalToastProvider>
    </PortalAccessProvider>
  );
}
