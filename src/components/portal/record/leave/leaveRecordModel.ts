import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import {
  deleteLeaveMessage,
  leaveFormFields,
  leaveOffers,
} from "../../workspace/admin/leaveRowModel";
import {
  type LeaveDecision,
  type LeaveListRow,
  leaveApprovalActions,
  leaveDateRange,
  leaveDurationText,
  leaveProgressText,
} from "../../workspace/admin/leaveViewModel";
import type { useRowDecisions } from "../../workspace/useRowDecisions";
import type { RecordAction, RecordChip } from "../RecordDocument";
import type { RecordFact } from "../RecordSection";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function leaveListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredLeaves);
}

export function leaveChips(row: LeaveListRow): RecordChip[] {
  return [
    { id: "type", label: row.leaveType || "Casual" },
    { id: "dates", label: leaveDateRange(row) },
    { id: "days", label: leaveDurationText(row) },
  ].filter((chip) => chip.label);
}

export function leaveFacts(row: LeaveListRow): RecordFact[] {
  const progress = leaveProgressText(row);
  return [
    { id: "department", label: "Department", value: row.department },
    { id: "type", label: "Leave type", value: row.leaveType || "Casual" },
    { id: "start", label: "Start date", value: formatDisplayDate(row.startDate) },
    { id: "end", label: "End date", value: formatDisplayDate(row.endDate) },
    ...(progress ? [{ id: "progress", label: "Progress", value: progress, wide: true }] : []),
    { id: "reason", label: "Reason", value: row.reason, wide: true },
  ];
}

/** What the Leave page offers for the same request: the next approval leads, the rest is under More. */
export function leaveActions(
  row: LeaveListRow,
  { access, decideLeave, deleteItem, has, openModal, removeLeave }: RecordWorkspace,
  { decide, savingAction }: ReturnType<typeof useRowDecisions>
) {
  const id = String(row.id);
  const pending = savingAction(row.id) !== undefined;
  const decision = (key: string, label: string, status: LeaveDecision): RecordAction => ({
    danger: status === "Rejected",
    id: key,
    label,
    onSelect: () =>
      decide({
        action: key,
        rowId: row.id,
        save: () => decideLeave({ leaveId: id, status }),
        successMessage:
          status === "Approved"
            ? `Approval recorded for ${row.staffName}`
            : `Leave rejected for ${row.staffName}`,
      }),
    pending,
    pendingLabel: "Saving…",
  });
  const [approve, ...laterStages] = leaveApprovalActions(row).map(({ key, label }) =>
    decision(key, label, "Approved")
  );
  const offers = leaveOffers(row, {
    access: access ?? {},
    canManageLeave: has(P.MANAGE_LEAVE),
  });
  const edit: RecordAction | null = offers.edit
    ? {
        id: "edit",
        label: "Edit leave",
        onSelect: () => openModal("leave_create", leaveFormFields(row)),
        pending,
        pendingLabel: "Saving…",
      }
    : null;
  const remove = offers.remove
    ? deleteRecordAction({
        args: { leaveId: id },
        confirmMessage: deleteLeaveMessage(row),
        deleteItem,
        label: "Delete leave",
        name: `leave for ${row.staffName}`,
        remove: removeLeave,
      })
    : null;
  return {
    main: approve ?? edit,
    menu: [
      ...laterStages,
      approve ? edit : null,
      row.canReject ? decision("reject", "Reject", "Rejected") : null,
      remove ? { ...remove, pending } : null,
    ].filter((item) => item !== null),
  };
}
