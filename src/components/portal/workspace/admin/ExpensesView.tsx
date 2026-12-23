"use client";

import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { decisionRowAttention } from "../portalAdminUtils";
import type { ExpensesViewProps, PortalExpenseListRow } from "../portalViewTypes";
import { useRowDecisions } from "../useRowDecisions";
import { expenseColumns } from "./expenseList/expenseColumns";
import { canActOnExpenses } from "./expenseList/expenseFacts";
import { useFocusAfterRowDecision } from "./useFocusAfterRowDecision";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

function expenseRowAttention(row: PortalExpenseListRow) {
  return decisionRowAttention(row.approvalStatus, "approval");
}

function expenseRowLabel(row: PortalExpenseListRow) {
  return `${row.category} expense`;
}

export function ExpensesView({
  decideExpenseFinance,
  decideExpenseManager,
  deleteItem,
  filtersActive = false,
  formSavingRowId,
  getExpenseAttachmentUrl,
  has,
  openModal,
  removeExpense,
  removeExpenseProof,
  rows,
  submitExpenseForApproval,
}: ExpensesViewProps) {
  const { decide, savingAction } = useRowDecisions();
  const { listRef, recoverFocus } = useFocusAfterRowDecision(rows);
  const { current, openRecord } = useRecordDrawer();
  return (
    <section aria-label="Expenses" className="outline-none" ref={listRef} tabIndex={-1}>
      <SelectableDataTable<PortalExpenseListRow>
        columns={expenseColumns({
          getExpenseAttachmentUrl,
          menu: canActOnExpenses(has)
            ? {
                decide,
                decideExpenseFinance,
                decideExpenseManager,
                deleteItem,
                openModal,
                recoverFocus,
                removeExpense,
                removeExpenseProof,
                savingAction,
                submitExpenseForApproval,
              }
            : undefined,
        })}
        columnsId="expenses"
        compact
        empty="No expenses yet."
        filtersActive={filtersActive}
        isSavingRow={(row) => row.id === formSavingRowId || savingAction(row.id) !== undefined}
        loadingRows={LOADING_ROWS}
        onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "expense" }, options)}
        openRowId={current?.kind === "expense" ? current.id : null}
        rowAttention={expenseRowAttention}
        rowLabel={expenseRowLabel}
        rows={rows}
      />
    </section>
  );
}
