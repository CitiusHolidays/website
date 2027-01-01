import { approvedLeave } from "@/lib/portal/leavePolicy";
import type { LeaveViewProps } from "../portalViewTypes";
import { type LeaveListRow, leaveDateRange } from "./leaveViewModel";

/** The list shows one line per request, so the question says which one, and what deleting undoes. */
export function deleteLeaveMessage(row: LeaveListRow) {
  const { leaveType = "Casual", staffName, status = "" } = row;
  const leave = leaveType.includes("Leave") ? leaveType : `${leaveType} leave`;
  const returned =
    status === "Approved" && leaveType !== "Leave Without Pay"
      ? " The days go back to their leave balance."
      : "";
  return `Delete ${status.toLowerCase()} ${leave} for ${staffName}, ${leaveDateRange(row)}?${returned} This cannot be undone.`;
}

/** The request as its form starts. */
export function leaveFormFields(row: LeaveListRow) {
  return {
    _linkedRecordId: row.staffId,
    _linkedRecordLabel: row.staffName,
    ...approvedLeave(row),
    endDate: row.endDate,
    entityId: String(row.id),
    leaveType: row.leaveType || "Casual",
    reason: row.reason,
    staffId: row.staffId,
    startDate: row.startDate,
    status: row.status,
  };
}

/** The server's answers for this request. One older than the page sends none; then the role decides. */
export function leaveOffers(
  row: LeaveListRow,
  { access, canManageLeave }: Pick<LeaveViewProps, "access"> & { canManageLeave: boolean }
) {
  const isOwnPending = access.staffId === row.staffId && row.status === "Pending";
  return {
    edit: row.canEdit ?? (canManageLeave || isOwnPending),
    remove: row.canDelete ?? canManageLeave,
  };
}
