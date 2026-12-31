"use client";

import { Bell } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { NotificationsLoading } from "@/components/portal/NotificationsLoading";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { lateCodeHelp, useLateCode } from "@/components/portal/useLateCode";
import { Button } from "@/components/ui/application-button";
import { fetchOnIntent, lateCode } from "@/lib/portal/lateCode";
import type { NotificationItem, notificationBellSummary } from "./notificationBellSummary";

const notificationList = lateCode(() =>
  import("@/components/portal/NotificationInbox").then((module) => module.NotificationInbox)
);
const bellIntent = fetchOnIntent(notificationList);

function NotificationUnreadBadge({
  shouldReduceMotion,
  unreadCount,
}: {
  shouldReduceMotion: boolean | null;
  unreadCount: number;
}) {
  return (
    <m.span
      animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, transform: "scale(1)" }}
      className="absolute top-0 right-0 min-w-5 rounded-full bg-citius-blue px-1.5 text-center font-bold text-white text-xs tabular-nums leading-5"
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.95)" }}
      transition={
        shouldReduceMotion ? { duration: 0 } : { duration: 0.15, ease: [0.23, 1, 0.32, 1] }
      }
    >
      {unreadCount > 99 ? "99+" : String(unreadCount)}
    </m.span>
  );
}

/** The list's code is on its way, or could not be loaded. */
function NotificationListWait({ failed, outdated }: { failed: boolean; outdated?: boolean }) {
  const { label, message, onPress } = lateCodeHelp(notificationList, outdated);
  return failed ? (
    <div className="px-5 py-10 text-center" role="alert">
      <p className="font-semibold text-brand-dark text-sm">Notifications could not be loaded</p>
      <p className="mt-1 text-brand-muted text-xs leading-5">{message}</p>
      <Button className="portal-small-btn mt-3" onClick={onPress} type="button">
        {label}
      </Button>
    </div>
  ) : (
    <NotificationsLoading />
  );
}

/** `phone` opens under the header; `rail` opens beside the icon rail; `plain` under the sidebar's bell. */
const PLACEMENT = {
  phone: { align: "right", side: "bottom", sideOffset: 12 },
  plain: { align: "left", side: "bottom", sideOffset: 8 },
  rail: { align: "left", side: "right", sideOffset: 12 },
} as const;

export function PortalNotificationsMenu({
  failed,
  hrefOf,
  loading,
  onActivate,
  onOpenChange,
  open,
  placement,
  shouldReduceMotion,
  summary,
}: {
  /** The read of the newest notifications failed, which is not the same as having none. */
  failed: boolean;
  hrefOf: (item: NotificationItem) => string | null;
  loading: boolean;
  onActivate: (item: NotificationItem) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  placement: keyof typeof PLACEMENT;
  shouldReduceMotion: boolean | null;
  summary: ReturnType<typeof notificationBellSummary>;
}) {
  const { notificationRows, shownUnreadCount, unreadCount, unreadCountIsLowerBound } = summary;
  const { align, side, sideOffset } = PLACEMENT[placement];
  const { code: NotificationInbox, outdated, status } = useLateCode(notificationList, open);
  const closeNotifications = () => onOpenChange(false);
  const renderNotificationTrigger = (props: React.ComponentProps<typeof Button>) => (
    <Button
      {...props}
      aria-label="Open notifications"
      className="portal-press relative grid size-11 place-items-center rounded-lg text-brand-muted transition-colors hover:bg-brand-dark/5 hover:text-brand-dark"
      onFocus={(event) => {
        props.onFocus?.(event);
        bellIntent.onFocus();
      }}
      onPointerEnter={(event) => {
        props.onPointerEnter?.(event);
        bellIntent.onPointerEnter();
      }}
      onTouchStart={(event) => {
        props.onTouchStart?.(event);
        bellIntent.onTouchStart();
      }}
      type="button"
    >
      <Bell aria-hidden="true" size={18} strokeWidth={1.75} />
      {unreadCount > 0 ? (
        <NotificationUnreadBadge
          shouldReduceMotion={shouldReduceMotion}
          unreadCount={unreadCount}
        />
      ) : null}
    </Button>
  );
  return (
    <PortalPopover
      align={align}
      aria-label="notifications"
      className="portal-shell-surface w-[min(23rem,calc(100vw-1rem))]"
      onOpenChange={onOpenChange}
      open={open}
      side={side}
      sideOffset={sideOffset}
      trigger={renderNotificationTrigger}
    >
      <div className="flex items-center justify-between gap-3 border-brand-border border-b px-4 py-3">
        <div className="font-heading font-semibold text-citius-blue text-sm">Notifications</div>
        {unreadCount > shownUnreadCount ? (
          <span className="text-brand-muted text-xs tabular-nums">
            {shownUnreadCount} of {unreadCount}
            {unreadCountIsLowerBound ? "+" : ""} unread
          </span>
        ) : null}
      </div>
      {failed ? (
        <p className="px-5 py-10 text-center text-brand-dark text-sm" role="alert">
          Notifications could not be loaded
        </p>
      ) : null}
      {NotificationInbox && !failed ? (
        <NotificationInbox
          compact
          hrefOf={hrefOf}
          items={notificationRows}
          loading={loading}
          onActivate={onActivate}
          unreadCount={unreadCount}
        />
      ) : null}
      {NotificationInbox || failed ? null : (
        <NotificationListWait failed={status === "failed"} outdated={outdated} />
      )}
      <div className="border-brand-border border-t px-4 py-3">
        <Link
          className="font-semibold text-citius-blue text-xs transition-colors duration-150 ease-[var(--portal-ease-out)] hover:text-brand-dark"
          href="/portal/activity"
          onClick={closeNotifications}
          prefetch={false}
        >
          View all notifications
        </Link>
      </div>
    </PortalPopover>
  );
}
