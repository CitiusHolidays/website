import { paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { expenseOutputValidator } from "./financeTicketingReturnContracts";
import { expenseCurrencyValidator } from "./financeValidators";
import { leaveActionFlagFields } from "./leaveActions";
import { leaveTypeValidator } from "./leavePolicy";

const isoDateTimeValidator = v.string();
const reviewStatusValidator = v.union(
  v.literal("Pending"),
  v.literal("Approved"),
  v.literal("Rejected")
);
const approvalOutputValidator = v.object({
  amount: v.number(),
  canDecide: v.optional(v.boolean()),
  createdAt: isoDateTimeValidator,
  // Only for an expense approval whose expense still exists.
  currency: v.optional(expenseCurrencyValidator),
  decidedAt: v.union(isoDateTimeValidator, v.null()),
  decidedByName: v.string(),
  decisionNote: v.string(),
  entityId: v.string(),
  entityType: v.string(),
  // Absent for staff the expenses read would not list this expense to.
  expense: v.optional(expenseOutputValidator.pick("jobCode", "particulars", "proofAttachment")),
  id: v.id("approvalRequests"),
  requestCode: v.string(),
  requestedByName: v.string(),
  status: v.union(
    v.literal("Pending"),
    v.literal("Approved"),
    v.literal("Rejected"),
    v.literal("Needs Info")
  ),
  summary: v.string(),
  type: v.string(),
  updatedAt: isoDateTimeValidator,
});
export const approvalListResultValidator = v.array(approvalOutputValidator);
export const approvalListPageResultValidator = paginationResultValidator(approvalOutputValidator);
export const approvalListRowResultValidator = v.union(approvalOutputValidator, v.null());
export const approvalIdResultValidator = v.object({ id: v.id("approvalRequests") });
export const countResultValidator = v.number();

export const leaveOutputValidator = v.object({
  ...leaveActionFlagFields,
  canApproveFinal: v.boolean(),
  canApproveHead: v.boolean(),
  canApproveHr: v.boolean(),
  canReject: v.boolean(),
  createdAt: isoDateTimeValidator,
  days: v.number(),
  decisionNote: v.string(),
  department: v.string(),
  endDate: v.string(),
  finalAuthorityName: v.string(),
  finalAuthorityStaffId: v.optional(v.id("staffUsers")),
  finalDecisionNote: v.string(),
  finalReviewedByName: v.string(),
  finalReviewStatus: reviewStatusValidator,
  fiscalYear: v.string(),
  headApproverName: v.string(),
  headApproverStaffId: v.optional(v.id("staffUsers")),
  headDecisionNote: v.string(),
  headReviewedByName: v.string(),
  headReviewerRole: v.string(),
  headReviewStatus: reviewStatusValidator,
  hrCopyName: v.string(),
  hrCopyStaffId: v.optional(v.id("staffUsers")),
  hrReviewedByName: v.string(),
  hrReviewStatus: reviewStatusValidator,
  id: v.id("staffLeaveRecords"),
  leaveType: leaveTypeValidator,
  reason: v.string(),
  staffEmail: v.string(),
  staffId: v.id("staffUsers"),
  staffName: v.string(),
  startDate: v.string(),
  status: reviewStatusValidator,
  updatedAt: isoDateTimeValidator,
});
export const leaveListResultValidator = v.array(leaveOutputValidator);
export const leaveListPageResultValidator = paginationResultValidator(leaveOutputValidator);
export const leaveListRowResultValidator = v.union(leaveOutputValidator, v.null());
export const leaveIdResultValidator = v.object({ id: v.id("staffLeaveRecords") });
export const leaveBalanceListResultValidator = v.array(
  v.object({
    accruedDays: v.number(),
    availableDays: v.number(),
    carriedForwardDays: v.number(),
    encashableDays: v.number(),
    fiscalYear: v.string(),
    leaveType: leaveTypeValidator,
    openingDays: v.number(),
    staffId: v.id("staffUsers"),
    staffName: v.string(),
    usedDays: v.number(),
  })
);

const activityOutputValidator = v.object({
  action: v.string(),
  actorName: v.string(),
  createdAt: isoDateTimeValidator,
  entityId: v.string(),
  entityType: v.string(),
  id: v.id("activityLogs"),
  message: v.string(),
});
export const activityListResultValidator = v.array(activityOutputValidator);
export const activityListPageResultValidator = paginationResultValidator(activityOutputValidator);
export const notificationListResultValidator = v.array(
  v.object({
    body: v.string(),
    createdAt: isoDateTimeValidator,
    entityId: v.string(),
    entityType: v.string(),
    id: v.id("notifications"),
    readAt: v.union(isoDateTimeValidator, v.null()),
    title: v.string(),
  })
);
export const notificationSummaryResultValidator = v.object({
  coverage: v.union(v.literal("complete"), v.literal("partial")),
  hasMoreUnread: v.optional(v.literal(true)),
  unreadCount: v.number(),
});
export const notificationBellStateResultValidator = v.object({
  coverage: v.union(v.literal("complete"), v.literal("partial")),
  hasMoreUnread: v.optional(v.literal(true)),
  notifications: notificationListResultValidator,
  unreadCount: v.number(),
});
export const nullableNotificationIdResultValidator = v.union(
  v.null(),
  v.object({ id: v.id("notifications") })
);
export const notificationIdResultValidator = v.object({ id: v.id("notifications") });
export const markedNotificationsResultValidator = v.object({ marked: v.number() });
