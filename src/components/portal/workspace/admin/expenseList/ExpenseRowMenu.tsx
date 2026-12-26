"use client";

import { Check, Paperclip, Pencil, Send, X } from "lucide-react";
import type { ReactNode } from "react";
import { type OptionalAction, QueryRowActions } from "@/components/portal/QueryRowActions";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import type { ExpensesViewProps, PortalExpenseListRow } from "../../portalViewTypes";
import { DeleteButton } from "../../portalWorkspaceListUi";
import type { RowDecide } from "../../useRowDecisions";
import {
  type ExpenseReject,
  type ExpenseStep,
  expenseDecisions,
  expenseFormFields,
  removeProofStep,
} from "./expenseSteps";

export interface ExpenseRowMenuProps
  extends Pick<
    ExpensesViewProps,
    | "decideExpenseFinance"
    | "decideExpenseManager"
    | "deleteItem"
    | "openModal"
    | "removeExpense"
    | "removeExpenseProof"
    | "submitExpenseForApproval"
  > {
  decide: RowDecide;
  recoverFocus: (rowId: PortalExpenseListRow["id"]) => void;
  savingAction: (rowId: PortalExpenseListRow["id"]) => string | undefined;
}

const STEP_ICONS = {
  financeApprove: <Check aria-hidden size={14} />,
  financeReject: <X aria-hidden size={14} />,
  managerApprove: <Check aria-hidden size={14} />,
  managerReject: <X aria-hidden size={14} />,
  removeProof: <Paperclip aria-hidden size={14} />,
  submit: <Send aria-hidden size={14} />,
} satisfies Record<(ExpenseReject | ExpenseStep)["key"], ReactNode>;

interface RowStep {
  danger?: boolean;
  icon: ReactNode;
  key: string;
  label: string;
  run: () => void;
}

/** A step as the row runs it: saved once per row, then focus goes to what the row can still do. */
function rowStep(
  step: ExpenseReject | ExpenseStep,
  row: PortalExpenseListRow,
  menu: ExpenseRowMenuProps
): RowStep {
  if ("ask" in step) {
    const { ask, danger, key, label } = step;
    return { danger, icon: STEP_ICONS[key], key, label, run: ask };
  }
  const { danger, key, label, save, successMessage } = step;
  return {
    danger,
    icon: STEP_ICONS[key],
    key,
    label,
    run: async () => {
      await menu.decide({ action: key, rowId: row.id, save, successMessage });
      menu.recoverFocus(row.id);
    },
  };
}

function menuItem(step: RowStep | null, disabled: boolean): OptionalAction {
  return step ? (
    <button
      className={step.danger ? "portal-danger-btn" : "portal-small-btn"}
      disabled={disabled}
      key={step.key}
      onClick={step.run}
      type="button"
    >
      {step.icon}
      <span>{step.label}</span>
    </button>
  ) : null;
}

/** The word a table row shows for its main action. Its name, its tooltip and phone cards say it all. */
const ROW_WORDS = ["approve", "Submit"];

const rowWord = (label: string) => ROW_WORDS.find((candidate) => label.includes(candidate));

function RowWord({ label }: { label: string }) {
  const word = rowWord(label);
  if (!word) {
    return <span>{label}</span>;
  }
  const at = label.indexOf(word);
  return (
    <span>
      <span className="md:sr-only">{label.slice(0, at)}</span>
      <span className="md:inline-block md:first-letter:uppercase">{word}</span>
      <span className="md:sr-only">{label.slice(at + word.length)}</span>
    </span>
  );
}

function mainAction(step: RowStep, saving: boolean): OptionalAction {
  return (
    <button
      className="portal-primary-btn"
      disabled={saving}
      onClick={step.run}
      title={saving ? undefined : step.label}
      type="button"
    >
      <SteadyLabel
        className="md:justify-items-start"
        label={step.label}
        saving={saving}
        tableLabel={rowWord(step.label)}
      >
        <RowWord label={step.label} />
      </SteadyLabel>
    </button>
  );
}

/** Delete is only for a draft that was never submitted; other rows say why it is not there. */
function deleteOrReason(row: PortalExpenseListRow, menu: ExpenseRowMenuProps): OptionalAction {
  const label = `${row.category} expense`;
  if (row.canDelete) {
    return (
      <DeleteButton
        className="portal-danger-btn"
        key="delete"
        label={label}
        onClick={() => menu.deleteItem(label, menu.removeExpense, { expenseId: String(row.id) })}
        type="button"
      />
    );
  }
  // The class puts this where Delete would be, last and apart; the note itself is not red.
  return (
    <button
      aria-disabled
      className="portal-danger-btn"
      key="retained"
      style={{ background: "transparent", cursor: "default" }}
      type="button"
    >
      <span className="block font-normal text-brand-muted">
        <span className="block">Retained for audit</span>
        <span className="block max-w-56 whitespace-normal text-[length:var(--portal-meta-size)] leading-snug">
          Expenses that entered approval are retained as audit records.
        </span>
      </span>
    </button>
  );
}

/** Shown while an approved expense, which has no main action, loses its proof. */
const SAVING = (
  <button className="portal-primary-btn" disabled type="button">
    Saving…
  </button>
);

/** One main action by where the expense stands: decide, else submit, else edit. The rest under More. */
export function ExpenseRowMenu({
  menu,
  row,
}: {
  menu: ExpenseRowMenuProps;
  row: PortalExpenseListRow;
}) {
  const saving = menu.savingAction(row.id) !== undefined;
  const editStep: RowStep | null =
    row.approvalStatus === "Approved"
      ? null
      : {
          icon: <Pencil aria-hidden size={14} />,
          key: "edit",
          label: "Edit",
          run: () => menu.openModal("expense", expenseFormFields(row)),
        };
  const [decision, ...otherDecisions] = expenseDecisions(row, menu).map((step) =>
    rowStep(step, row, menu)
  );
  const main = decision ?? editStep;
  const removeProof = removeProofStep(row, menu);
  return (
    <div className="flex" data-row-actions={String(row.id)}>
      <QueryRowActions
        label={`${row.category} expense ${row.jobCode ?? ""}`.trim()}
        overflowActions={[
          decision ? menuItem(editStep, false) : null,
          ...otherDecisions.map((step) => menuItem(step, saving)),
          menuItem(removeProof && rowStep(removeProof, row, menu), saving),
          deleteOrReason(row, menu),
        ]}
        primaryAction={main ? mainAction(main, saving) : saving && SAVING}
      />
    </div>
  );
}
