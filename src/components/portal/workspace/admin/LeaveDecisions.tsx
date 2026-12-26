"use client";

import type { ActionElement } from "@/components/portal/QueryRowActions";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { type LeaveDecision, type LeaveListRow, leaveApprovalActions } from "./leaveViewModel";

export interface LeaveDecisionState {
  onDecide: (row: LeaveListRow, status: LeaveDecision, action: string) => void;
  savingAction: (rowId: LeaveListRow["id"]) => string | undefined;
}

export interface LeaveDecisionButtonSet {
  approve: ActionElement[];
  reject: ActionElement | null;
}

interface LeaveDecisionButtonInput {
  action: string;
  className: string;
  /** In the More menu words start at the left edge; a button of its own centres them. */
  inMenu: boolean;
  label: string;
  status: LeaveDecision;
}

/**
 * The approve buttons that apply to this row, then Reject. Each names its stage in full.
 */
export function leaveDecisionButtons({
  decisions,
  row,
}: {
  decisions: LeaveDecisionState;
  row: LeaveListRow;
}): LeaveDecisionButtonSet {
  const saving = decisions.savingAction(row.id);
  // Plain buttons, not components: the More menu adds its own click, role and ref to them.
  const decisionButton = ({
    action,
    className: look,
    inMenu,
    label,
    status,
  }: LeaveDecisionButtonInput) => {
    const isSaving = saving === action;
    return (
      <button
        aria-label={isSaving ? undefined : `${label} for ${row.staffName}`}
        className={look}
        disabled={saving !== undefined}
        key={action}
        onClick={() => decisions.onDecide(row, status, action)}
        type="button"
      >
        <SteadyLabel
          className={inMenu ? "justify-items-start" : ""}
          label={label}
          saving={isSaving}
        />
      </button>
    );
  };
  return {
    approve: leaveApprovalActions(row).map((action, index) =>
      decisionButton({
        action: action.key,
        className: "portal-small-btn",
        inMenu: index > 0,
        label: action.label,
        status: "Approved",
      })
    ),
    reject: row.canReject
      ? decisionButton({
          action: "reject",
          className: "portal-danger-btn",
          inMenu: true,
          label: "Reject",
          status: "Rejected",
        })
      : null,
  };
}
