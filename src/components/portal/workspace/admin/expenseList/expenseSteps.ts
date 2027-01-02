import { formatMoney } from "@convex/lib/money";
import type { RecordWorkspace } from "@/components/portal/record/recordTypes";
import { formSubject } from "@/lib/portal/formSubject";
import type { ExpensesViewProps, PortalExpenseListRow } from "../../portalViewTypes";

/** What a row and its open record put into the edit form. */
export function expenseFormFields(row: PortalExpenseListRow) {
  return {
    _linkedRecordId: row.jobCardId || "",
    _linkedRecordLabel: row.jobCode || "",
    amount: String(row.amount),
    cardAmount: String(row.cardAmount),
    cashAmount: String(row.cashAmount),
    category: row.category,
    currency: row.currency,
    entityId: String(row.id),
    epayAmount: String(row.epayAmount),
    expenseDate: row.expenseDate,
    expenseType: row.jobCardId ? "jobCard" : "office",
    jobCardId: row.jobCardId || "",
    notes: row.notes,
    paidBy: row.paidBy,
    particulars: row.particulars,
    tourManagerName: row.tourManagerName,
  };
}

/** A command that saves at once, in the words of its button and of the message after it. */
export interface ExpenseStep<
  Key extends string = "financeApprove" | "managerApprove" | "removeProof" | "submit",
> {
  danger?: boolean;
  key: Key;
  label: string;
  save: () => Promise<Awaited<ReturnType<ExpenseSaves[keyof ExpenseSaves]>>>;
  successMessage: string;
}

/** A rejection: it opens a form first, as it needs a reason. */
export interface ExpenseReject {
  ask: () => void;
  danger: true;
  key: "financeReject" | "managerReject";
  label: string;
}

type ExpenseSaves = Pick<
  ExpensesViewProps,
  | "decideExpenseFinance"
  | "decideExpenseManager"
  | "removeExpenseProof"
  | "submitExpenseForApproval"
>;
export type ExpenseCommands = ExpenseSaves & Pick<ExpensesViewProps, "openModal">;

/** The claim in its row's own facts. The row does not hold who claimed it. */
const rejectedClaim = ({
  amount,
  category,
  currency,
  jobCode,
  particulars,
}: PortalExpenseListRow) =>
  formSubject(
    `${category} expense`,
    particulars,
    jobCode,
    amount ? formatMoney(amount, currency) : null
  );

/** The decisions this person may take now. The first of them is the main action. */
export function expenseDecisions(
  row: PortalExpenseListRow,
  commands: ExpenseCommands
): (ExpenseReject | ExpenseStep)[] {
  const expenseId = String(row.id);
  const steps: (ExpenseReject | ExpenseStep)[] = [];
  const reject = (rejectAs: "finance" | "manager") => () =>
    commands.openModal("expenseReject", {
      _subject: rejectedClaim(row),
      decisionNote: "",
      expenseId,
      rejectAs,
    });
  if (row.canApproveManager) {
    steps.push(
      {
        key: "managerApprove",
        label: "Manager approve",
        save: () => commands.decideExpenseManager({ expenseId, status: "Approved" }),
        successMessage: "Expense manager-approved.",
      },
      {
        ask: reject("manager"),
        danger: true,
        key: "managerReject",
        label: "Manager reject",
      }
    );
  }
  if (row.canApproveFinance) {
    steps.push(
      {
        key: "financeApprove",
        label: "Finance approve",
        save: () =>
          commands.decideExpenseFinance({
            expenseId,
            reimbursementStatus: "Pending",
            status: "Approved",
          }),
        successMessage: "Expense finance-approved.",
      },
      {
        ask: reject("finance"),
        danger: true,
        key: "financeReject",
        label: "Finance reject",
      }
    );
  }
  if (row.canSubmit) {
    steps.push({
      key: "submit",
      label: "Submit for approval",
      save: () => commands.submitExpenseForApproval({ expenseId }),
      successMessage: "Expense submitted for approval.",
    });
  }
  return steps;
}

export function removeProofStep(
  row: PortalExpenseListRow,
  commands: ExpenseCommands
): ExpenseStep | null {
  const proof = row.proofAttachment;
  return proof && row.canEdit
    ? {
        key: "removeProof",
        label: "Remove expense proof",
        save: () => commands.removeExpenseProof({ attachmentId: proof.id }),
        successMessage: "Expense proof removed.",
      }
    : null;
}

/** Says that an approved expense was paid back, or takes that back. For the open expense only. */
export function paidBackStep(
  row: PortalExpenseListRow,
  commands: Pick<RecordWorkspace, "setExpensePaidBack">
): ExpenseStep<"markPaidBack" | "takeBackPaid"> | null {
  if (!row.canSetPaidBack) {
    return null;
  }
  const expenseId = String(row.id);
  return row.reimbursementStatus === "Reimbursed"
    ? {
        key: "takeBackPaid",
        label: "Not paid back yet",
        save: () => commands.setExpensePaidBack({ expenseId, paidBack: false }),
        successMessage: "Expense is not paid back yet.",
      }
    : {
        key: "markPaidBack",
        label: "Mark as paid back",
        save: () => commands.setExpensePaidBack({ expenseId, paidBack: true }),
        successMessage: "Expense marked as paid back.",
      };
}
