import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { assertAnyPermission, isAllowed } from "./actionGates";
import { isHrReviewer, PERMISSIONS, type PortalAccess } from "./lib";

/** What staff may do with a leave request, apart from its approval (getLeaveApprovalActionsForApprover). */
export const LEAVE_DELETE_PERMISSIONS = [PERMISSIONS.MANAGE_LEAVE, PERMISSIONS.MANAGE_STAFF];

export function assertMayEditLeave(access: PortalAccess, leave: Doc<"staffLeaveRecords">) {
  assertAnyPermission(access, [PERMISSIONS.REQUEST_LEAVE]);
  if (isHrReviewer(access)) {
    return;
  }
  if (leave.staffId !== access.staffId) {
    throw new ConvexError("FORBIDDEN");
  }
  if (leave.status !== "Pending") {
    throw new ConvexError("Only pending leave requests can be edited");
  }
}

export const leaveActionFlagFields = { canDelete: v.boolean(), canEdit: v.boolean() };

export async function leaveActionFlags(access: PortalAccess, leave: Doc<"staffLeaveRecords">) {
  return {
    canDelete: await isAllowed(() => assertAnyPermission(access, LEAVE_DELETE_PERMISSIONS)),
    canEdit: await isAllowed(() => assertMayEditLeave(access, leave)),
  };
}
