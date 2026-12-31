"use client";

import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import type { ApprovalsViewProps, PortalApprovalListRow } from "../../portalViewTypes";
import { DeleteButton } from "../../portalWorkspaceListUi";
import type { RowDecide } from "../../useRowDecisions";
import { approvalAmountText, decisionFormFields } from "./approvalFacts";

export interface ApprovalRowActionsProps
  extends Pick<
    ApprovalsViewProps,
    "decideApproval" | "deleteItem" | "openModal" | "removeApproval"
  > {
  canDelete: boolean;
  decide: RowDecide;
  isSaving: (row: PortalApprovalListRow) => boolean;
  recoverFocus: (rowId: PortalApprovalListRow["id"]) => void;
  watchRow: (row: PortalApprovalListRow) => void;
}

/**
 * While a request is open: Approve as a button, Request Details and Reject in the menu, as on the home.
 * Delete after that.
 */
export function ApprovalRowActions({
  canDelete,
  decide,
  decideApproval,
  deleteItem,
  isSaving,
  openModal,
  recoverFocus,
  removeApproval,
  row,
  watchRow,
}: ApprovalRowActionsProps & { row: PortalApprovalListRow }) {
  const approvalId = String(row.id);
  const code = row.requestCode;
  if (row.status === "Pending" ? row.canDecide === false : !canDelete) {
    return null;
  }
  if (row.status !== "Pending") {
    const remove = () => deleteItem(code, removeApproval, { approvalId });
    return (
      <div className="flex" data-row-actions={approvalId}>
        <QueryRowActions
          label={code}
          overflowActions={[
            <DeleteButton
              className="portal-danger-btn"
              key="delete"
              label={code}
              onClick={remove}
              type="button"
            />,
          ]}
        />
      </div>
    );
  }
  const saving = isSaving(row);
  const approve = async () => {
    await decide({
      action: "approve",
      rowId: row.id,
      save: () => decideApproval({ approvalId, status: "Approved" }),
      successMessage: "Approval approved.",
    });
    recoverFocus(row.id);
  };
  const openDecision = (approvalStatus: "Needs Info" | "Rejected") => {
    watchRow(row);
    openModal("approvalDecide", decisionFormFields(row, approvalStatus, approvalAmountText(row)));
  };
  const requestDetails = () => openDecision("Needs Info");
  const reject = () => openDecision("Rejected");
  // Plain buttons, not components: the menu adds its own click, role and ref to them.
  return (
    <div className="flex" data-row-actions={approvalId}>
      <QueryRowActions
        label={code}
        overflowActions={[
          <button
            aria-label={`Request Details ${code}`}
            className="portal-small-btn"
            disabled={saving}
            key="details"
            onClick={requestDetails}
            type="button"
          >
            Request Details
          </button>,
          <button
            aria-label={`Reject ${code}`}
            className="portal-danger-btn"
            disabled={saving}
            key="reject"
            onClick={reject}
            type="button"
          >
            Reject
          </button>,
        ]}
        primaryAction={
          <button
            aria-label={`${saving ? "Saving…" : "Approve"} ${code}`}
            className="portal-small-btn"
            disabled={saving}
            onClick={approve}
            type="button"
          >
            <SteadyLabel className="md:justify-items-start" label="Approve" saving={saving} />
          </button>
        }
      />
    </div>
  );
}
