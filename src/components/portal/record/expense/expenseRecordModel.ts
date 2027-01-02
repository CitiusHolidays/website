import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate } from "@/lib/formatDate";
import { reimbursementText } from "@/lib/portal/constants";
import {
  canActOnExpenses,
  splitText,
  stageText,
} from "../../workspace/admin/expenseList/expenseFacts";
import {
  type ExpenseReject,
  type ExpenseStep,
  expenseDecisions,
  expenseFormFields,
  paidBackStep,
  removeProofStep,
} from "../../workspace/admin/expenseList/expenseSteps";
import type { PortalExpenseListRow } from "../../workspace/portalViewTypes";
import type { useRowDecisions } from "../../workspace/useRowDecisions";
import type { MissingFact } from "../missingFact";
import type { RecordAction, RecordChip } from "../RecordDocument";
import type { RecordFact } from "../RecordSection";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function expenseListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredExpenses);
}

/** The words the list's Delete question uses too. */
export function expenseName(row: PortalExpenseListRow) {
  return `${row.category} expense`;
}

function amountText(row: PortalExpenseListRow) {
  return row.amount ? formatMoney(row.amount, row.currency) : "";
}

function dateText(value: string | null | undefined) {
  return value ? formatDisplayDate(value) : "";
}

const said = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

export function expenseChips(row: PortalExpenseListRow): RecordChip[] {
  return [
    { id: "amount", label: amountText(row) },
    { id: "date", label: dateText(row.expenseDate) },
    { id: "job", label: row.jobCode },
  ].filter((chip) => chip.label);
}

export function paymentFacts(row: PortalExpenseListRow): RecordFact[] {
  return [
    { id: "amount", label: "Amount", value: amountText(row) },
    { id: "currency", label: "Currency", value: row.currency },
    { id: "split", label: "Split", value: splitText(row) },
    { id: "paid-by", label: "Paid by", value: row.paidBy },
  ];
}

export function approvalFacts(row: PortalExpenseListRow): RecordFact[] {
  return [
    { id: "approval", label: "Approval", value: said(row.approvalStatus, stageText(row)) },
    ...(row.submitNeeds
      ? [{ id: "submit-needs", label: "Before you can submit", value: row.submitNeeds, wide: true }]
      : []),
    ...(row.rejectionReason
      ? [{ id: "reason", label: "Reason", value: row.rejectionReason, wide: true }]
      : []),
    {
      id: "reimbursement",
      label: "Reimbursement",
      value: said(
        reimbursementText(row.reimbursementStatus),
        row.paidBackByName,
        dateText(row.paidBackAt)
      ),
    },
    {
      id: "manager",
      label: "Manager review",
      value: said(
        row.managerReviewStatus || "Pending",
        row.managerReviewedByName,
        dateText(row.managerReviewedAt)
      ),
    },
    {
      id: "finance",
      label: "Finance review",
      value: said(
        row.financeReviewStatus || "Pending",
        row.financeReviewedByName,
        dateText(row.financeReviewedAt)
      ),
    },
    ...(row.submittedForApprovalAt
      ? [
          {
            id: "submitted",
            label: "Submitted for approval",
            value: dateText(row.submittedForApprovalAt),
          },
        ]
      : []),
  ];
}

/** The row's actions in the row's order: the first decision leads, otherwise Edit. */
export function expenseActions(
  row: PortalExpenseListRow,
  workspace: RecordWorkspace,
  { decide, savingAction }: ReturnType<typeof useRowDecisions>
) {
  if (!canActOnExpenses(workspace.has)) {
    return { kept: false, main: null, menu: [] };
  }
  const pending = savingAction(row.id) !== undefined;
  const action = (step: ExpenseReject | ExpenseStep<string>): RecordAction => ({
    danger: step.danger,
    id: step.key,
    label: step.label,
    onSelect: () =>
      "ask" in step
        ? step.ask()
        : decide({
            action: step.key,
            rowId: row.id,
            save: step.save,
            successMessage: step.successMessage,
          }),
    pending,
    pendingLabel: "Saving…",
  });
  const edit: RecordAction | null = row.canEdit
    ? {
        id: "edit",
        label: "Edit expense",
        onSelect: () => workspace.openModal("expense", expenseFormFields(row)),
        pending,
        pendingLabel: "Saving…",
      }
    : null;
  const [decision, ...others] = expenseDecisions(row, workspace).map(action);
  const removeProof = removeProofStep(row, workspace);
  const paidBack = paidBackStep(row, workspace);
  const paidBackAction = paidBack ? action(paidBack) : null;
  // Taking it back is for a mistake, so it waits in the menu.
  const isMarked = paidBack?.key === "takeBackPaid";
  const remove = row.canDelete
    ? deleteRecordAction({
        args: { expenseId: String(row.id) },
        deleteItem: workspace.deleteItem,
        label: "Delete expense",
        name: expenseName(row),
        remove: workspace.removeExpense,
      })
    : null;
  return {
    /** It entered approval, so there is no Delete. A draft can lack Delete for other reasons. */
    kept: !row.canDelete && Boolean(row.submittedForApprovalAt),
    main: decision ?? edit ?? (isMarked ? null : paidBackAction),
    menu: [
      decision ? edit : null,
      ...others,
      isMarked ? paidBackAction : null,
      removeProof ? action(removeProof) : null,
      remove ? { ...remove, pending } : null,
    ].filter((item) => item !== null),
  };
}

/** What staff ask for next, the first one first. */
export function missingFacts(row: PortalExpenseListRow): MissingFact[] {
  return [
    {
      actionLabel: "Add proof",
      id: "proof",
      message: "No proof is attached yet.",
      missing: !row.proofAttachment,
    },
    {
      actionLabel: "Add date",
      id: "date",
      message: "The date is not set.",
      missing: !row.expenseDate,
    },
  ];
}
