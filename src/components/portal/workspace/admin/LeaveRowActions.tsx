import { type OptionalAction, QueryRowActions } from "@/components/portal/QueryRowActions";
import type { LeaveViewProps } from "../portalViewTypes";
import { DeleteButton, EditButton } from "../portalWorkspaceListUi";
import { type LeaveDecisionState, leaveDecisionButtons } from "./LeaveDecisions";
import { deleteLeaveMessage, leaveFormFields, leaveOffers } from "./leaveRowModel";
import type { LeaveListRow } from "./leaveViewModel";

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
  const edit = () => openModal("leave_create", leaveFormFields(row));
  const remove = () => {
    deleteItem(
      recordLabel,
      removeLeave,
      { leaveId: String(row.id) },
      { confirmMessage: deleteLeaveMessage(row) }
    );
  };
  const {
    approve: [approve, ...laterStages],
    reject,
  } = leaveDecisionButtons({ decisions, row });
  const offers = leaveOffers(row, { access, canManageLeave });
  const editButton: OptionalAction = offers.edit ? (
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
        offers.remove ? (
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
