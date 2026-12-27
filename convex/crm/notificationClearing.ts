import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { insertWithE2eOwnership } from "./lib/e2eOwnership";
import { canReceiveNotification } from "./lib/notificationRecipients";
import { isStaffRole } from "./lib/rolePolicy";
import {
  fetchIndexedNotificationBatches,
  type NotificationAccess,
  notificationReadAtForAccess,
  notificationReadTimesForAccess,
} from "./notificationReads";
import {
  adjustNotificationReadTargetCount,
  NOTIFICATION_UNREAD_PROJECTION_VERSION,
  notificationIdentityProjectionKey,
  notificationTargetProjectionKey,
  notificationUnreadSummaryFromProjection,
} from "./notificationUnreadProjection";

/** Notices read at once from each place a person gets them: their own, and each of their roles. */
const NEWEST_PER_SOURCE = 100;
/** Older notices read in each background step. */
const OLDER_PAGE_SIZE = 200;

async function markRead(
  ctx: MutationCtx,
  access: NotificationAccess,
  rows: Doc<"notifications">[],
  readAt: number
) {
  const visible = rows.filter((row) => canReceiveNotification(row, access));
  const receiptTimes = await notificationReadTimesForAccess(ctx, access, visible);
  const unread = visible.filter((row) => !notificationReadAtForAccess(row, access, receiptTimes));
  const identity = access.staffId
    ? { staffId: access.staffId }
    : { authUserId: access.authUserId ?? undefined };
  const projectionIdentityKey = notificationIdentityProjectionKey(identity);
  const readPerTarget = new Map<string, number>();
  for (const row of unread) {
    const targetKey = notificationTargetProjectionKey(row);
    readPerTarget.set(targetKey, (readPerTarget.get(targetKey) ?? 0) + 1);
  }
  await Promise.all([
    ...unread.map((row) =>
      insertWithE2eOwnership(
        ctx,
        "notificationReads",
        {
          ...identity,
          notificationId: row._id,
          projectionIdentityKey,
          projectionTargetKey: notificationTargetProjectionKey(row),
          projectionVersion: NOTIFICATION_UNREAD_PROJECTION_VERSION,
          readAt,
        },
        { authUserId: access.authUserId }
      )
    ),
    ...[...readPerTarget].map(([targetKey, count]) =>
      adjustNotificationReadTargetCount(ctx, projectionIdentityKey, targetKey, count, readAt)
    ),
  ]);
  return unread.length;
}

async function nothingUnread(ctx: MutationCtx, access: NotificationAccess) {
  const summary = await notificationUnreadSummaryFromProjection(ctx, access);
  return summary?.unreadCount === 0;
}

/**
 * Reads every notice a person can see, for that person only. The newest are read now, so the bell
 * empties at once; a longer history goes on in the background, one bounded page at a time.
 */
export async function clearNotifications(ctx: MutationCtx, access: NotificationAccess) {
  const pressedAt = Date.now();
  const { hitCap, rows } = await fetchIndexedNotificationBatches(ctx, access, NEWEST_PER_SOURCE);
  const marked = await markRead(ctx, access, rows, pressedAt);
  if (hitCap && !(await nothingUnread(ctx, access))) {
    await ctx.scheduler.runAfter(0, internal.crm.notificationClearing.clearOlder, {
      authUserId: access.authUserId ?? undefined,
      cursor: null,
      pressedAt,
      roles: access.roles,
      source: 0,
      staffId: access.staffId ?? undefined,
    });
  }
  return marked;
}

/** One page of the notices that stood when Clear all was pressed. Later notices stay unread. */
function olderNotices(
  ctx: MutationCtx,
  access: NotificationAccess,
  source: number,
  pressedAt: number
) {
  const { authUserId, staffId } = access;
  const notices = ctx.db.query("notifications");
  const sources = [
    ...(staffId
      ? [
          () =>
            notices.withIndex("by_recipientStaffId_createdAt", (q) =>
              q.eq("recipientStaffId", staffId).lte("createdAt", pressedAt)
            ),
        ]
      : []),
    ...(authUserId
      ? [
          () =>
            notices.withIndex("by_recipientUserId_createdAt", (q) =>
              q.eq("recipientUserId", authUserId).lte("createdAt", pressedAt)
            ),
        ]
      : []),
    ...access.roles
      .filter(isStaffRole)
      .map(
        (role) => () =>
          notices.withIndex("by_recipientRole_createdAt", (q) =>
            q.eq("recipientRole", role).lte("createdAt", pressedAt)
          )
      ),
  ];
  return sources[source]?.();
}

export const clearOlder = internalMutation({
  args: {
    authUserId: v.optional(v.string()),
    cursor: v.union(v.string(), v.null()),
    pressedAt: v.number(),
    roles: v.array(v.string()),
    source: v.number(),
    staffId: v.optional(v.id("staffUsers")),
  },
  handler: async (ctx, args): Promise<null> => {
    const { cursor, pressedAt, source, ...access } = args;
    const notices = olderNotices(ctx, access, source, pressedAt);
    if (!notices || (await nothingUnread(ctx, access))) {
      return null;
    }
    const { continueCursor, isDone, page } = await notices
      .order("desc")
      .paginate({ cursor, numItems: OLDER_PAGE_SIZE });
    await markRead(ctx, access, page, pressedAt);
    await ctx.scheduler.runAfter(0, internal.crm.notificationClearing.clearOlder, {
      ...args,
      cursor: isDone ? null : continueCursor,
      source: isDone ? source + 1 : source,
    });
    return null;
  },
  returns: v.null(),
});
