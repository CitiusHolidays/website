import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export interface NotificationItem {
  body?: string;
  entityId?: string;
  entityType?: string;
  id: string;
  readAt?: string | number | null;
  title?: string;
}

type NotificationBellState =
  | FunctionReturnType<typeof api.crm.activity.notificationBellState>
  | undefined;

export function notificationBellSummary(notificationBellState: NotificationBellState) {
  // SAFETY: the notificationBellState Convex validator is the source of NotificationItem's fields.
  const notificationRows = (notificationBellState?.notifications ?? []) as NotificationItem[];
  const shownUnreadCount = notificationRows.filter((item) => !item.readAt).length;
  return {
    notificationRows,
    shownUnreadCount,
    unreadCount: notificationBellState?.unreadCount ?? shownUnreadCount,
    unreadCountIsLowerBound: Boolean(
      notificationBellState &&
        "hasMoreUnread" in notificationBellState &&
        notificationBellState.hasMoreUnread
    ),
  };
}
