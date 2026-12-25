import {
  getNotificationHref as sharedNotificationHref,
  recordHrefFor as sharedRecordHref,
} from "@convex/crm/notificationPaths";

// One table for the bell, the homes and the emails, so they cannot lead to different places.
export const getNotificationHref = sharedNotificationHref;
export const recordHrefFor = sharedRecordHref;
