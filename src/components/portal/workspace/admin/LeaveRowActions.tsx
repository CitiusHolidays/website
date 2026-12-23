import { type OptionalAction, QueryRowActions } from "@/components/portal/QueryRowActions";
import type { LeaveViewProps } from "../portalViewTypes";
import { DeleteButton, EditButton } from "../portalWorkspaceListUi";
import { type LeaveDecisionState, leaveDecisionButtons } from "./LeaveDecisions";
import { type LeaveListRow, leaveDateRange } from "./leaveViewModel";

/** The list shows one line per request, so the question says which one, and what deleting undoes. */
function deleteLeaveMessage(row: LeaveListRow) {
  const { leaveType = "Casual", staffName, status = "" } = row;
  const leave = leaveType.includes("Leave") ? leaveType : `${leaveType} leave`;
  const returned =
    status === "Approved" && leaveType !== "Leave Without Pay"
      ? " The days go back to their leave balance."
      : "";
  return `Delete ${status.toLowerCase()} ${leave} for ${staffName}, ${leaveDateRange(row)}?${returned} This cannot be undone.`;
}

export interface LeaveRowActionsInput
  extends Pick<LeaveViewProps, "access" | "deleteItem" | "openModal" | "removeLeave"> {
  canManageLeave: boolean;
  decisions: LeaveDecisionState;
}

/**
 * What this person may do with a request, the same in the approval queue and in the table: the next
 * decision stays in the row and the rest is under More.
 */
export function LeaveRowActions({
  access,
  canManageLeave,
  decisions,
  deleteItem,
  openModal,
  removeLeave,
  row,
}: LeaveRowActionsInput & { row: LeaveListRow }) {
  const recordLabel = `leave for ${row.staffName}`;
  const edit = () => {
    openModal("leave_create", {
      _linkedRecordId: row.staffId,
      _linkedRecordLabel: row.staffName,
      endDate: row.endDate,
      entityId: String(row.id),
      leaveType: row.leaveType || "Casual",
      reason: row.reason,
      staffId: row.staffId,
      startDate: row.startDate,
      status: row.status,
    });
  };
  const remove = () => {
    deleteItem(
      recordLabel,
      removeLeave,
      { leaveId: String(row.id) },
      { confirmMessage: deleteLeaveMessage(row) }
    );
  };
  const canEditOwnRequest = access.staffId === row.staffId && row.status === "Pending";
  const {
    approve: [approve, ...laterStages],
    reject,
  } = leaveDecisionButtons({ decisions, row });
  const editButton: OptionalAction =
    canManageLeave || canEditOwnRequest ? (
      <EditButton aria-label={`Edit ${recordLabel}`} key="edit" onClick={edit} type="button" />
    ) : null;
  // Staff who do not manage leave have one thing to do with their own request, so it needs no menu.
  const editInRow = !(approve || canManageLeave);
  return (
    <QueryRowActions
      label={recordLabel}
      overflowActions={[
        ...laterStages,
        editInRow ? null : editButton,
        reject,
        canManageLeave ? (
          <DeleteButton
            className="portal-danger-btn"
            key="delete"
            label={recordLabel}
            onClick={remove}
            type="button"
          />
        ) : null,
      ]}
      primaryAction={editInRow ? editButton : approve}
    />
  );
}
