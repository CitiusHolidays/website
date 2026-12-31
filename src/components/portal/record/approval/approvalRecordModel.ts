import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { canDecideApprovals } from "@/lib/portal/permissions";
import { timeInStage } from "@/lib/portal/queryListPresentation";
import {
  approvalAmountText,
  decisionFormFields,
  purposeOf,
} from "../../workspace/admin/approvalList/approvalFacts";
import type { PortalApprovalListRow } from "../../workspace/portalViewTypes";
import type { useRowDecisions } from "../../workspace/useRowDecisions";
import type { RecordAction, RecordChip } from "../RecordDocument";
import type { RecordFact } from "../RecordSection";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function approvalListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredApprovals);
}

/** The server gives one request to any of these. */
export function canReadApproval({ canFetch, has }: Pick<RecordWorkspace, "canFetch" | "has">) {
  return (
    Boolean(canFetch) && (has(P.VIEW_APPROVALS) || has(P.APPROVE_EXPENSES) || has(P.MANAGE_FINANCE))
  );
}

export function approvalTitle(row: PortalApprovalListRow) {
  return purposeOf(row) || row.requestCode;
}

export function approvalChips(row: PortalApprovalListRow): RecordChip[] {
  return [
    { id: "amount", label: approvalAmountText(row) },
    { id: "requested-by", label: row.requestedByName },
    { id: "job", label: row.expense?.jobCode },
  ].filter((chip) => chip.label);
}

export function requestFacts(row: PortalApprovalListRow, today: string): RecordFact[] {
  const open = row.status === "Pending";
  const waited = open ? timeInStage(row.createdAt, today) : null;
  const asked = row.createdAt ? formatDisplayDate(row.createdAt) : "";
  return [
    { id: "amount", label: "Amount", value: approvalAmountText(row) },
    { id: "requested-by", label: "Requested by", value: row.requestedByName },
    { id: "type", label: "Type", value: row.type },
    open
      ? {
          id: "waiting",
          label: "Waiting since",
          value: [asked, waited].filter(Boolean).join(" · "),
        }
      : { id: "requested", label: "Requested on", value: asked },
  ];
}

/** Nothing until someone has decided. */
export function decisionFacts(row: PortalApprovalListRow): RecordFact[] {
  if (row.status === "Pending" && !row.decisionNote) {
    return [];
  }
  return [
    { id: "decided-by", label: "Decided by", value: row.decidedByName },
    {
      id: "decided-on",
      label: "Decided on",
      value: row.decidedAt ? formatDisplayDate(row.decidedAt) : "",
    },
    { id: "note", label: "Note", value: row.decisionNote, wide: true },
  ];
}

interface ApprovalActions {
  main: RecordAction | null;
  menu: RecordAction[];
}

/** The row's three decisions while a request is open; Delete after that. */
export function approvalActions(
  row: PortalApprovalListRow,
  workspace: RecordWorkspace,
  { decide, savingAction }: ReturnType<typeof useRowDecisions>
): ApprovalActions {
  const { decideApproval, deleteItem, has, openModal, removeApproval } = workspace;
  const approvalId = String(row.id);
  const mayAct =
    row.status === "Pending"
      ? canDecideApprovals(has) && row.canDecide !== false
      : has(P.APPROVE_EXPENSES);
  if (!mayAct) {
    return { main: null, menu: [] };
  }
  if (row.status !== "Pending") {
    return {
      main: null,
      menu: [
        deleteRecordAction({
          args: { approvalId },
          deleteItem,
          label: "Delete approval",
          name: row.requestCode,
          remove: removeApproval,
        }),
      ],
    };
  }
  const pending = savingAction(row.id) !== undefined;
  const askFor = (approvalStatus: "Needs Info" | "Rejected") => () =>
    openModal("approvalDecide", decisionFormFields(row, approvalStatus, approvalAmountText(row)));
  return {
    main: {
      id: "approve",
      label: "Approve",
      onSelect: () =>
        decide({
          action: "approve",
          rowId: row.id,
          save: () => decideApproval({ approvalId, status: "Approved" }),
          successMessage: "Approval approved.",
        }),
      pending,
      pendingLabel: "Saving…",
    },
    menu: [
      { id: "details", label: "Request Details", onSelect: askFor("Needs Info"), pending },
      { danger: true, id: "reject", label: "Reject", onSelect: askFor("Rejected"), pending },
    ],
  };
}
