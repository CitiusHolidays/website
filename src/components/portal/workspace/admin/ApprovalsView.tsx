"use client";

import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { canDecideApprovals } from "@/lib/portal/permissions";
import { decisionRowAttention } from "../portalAdminUtils";
import type { ApprovalsViewProps, PortalApprovalListRow } from "../portalViewTypes";
import { useActiveLocalReferenceDate } from "../usePortalReferenceClock";
import { useRowDecisions } from "../useRowDecisions";
import { approvalColumns } from "./approvalList/approvalColumns";
import { useFocusAfterRowDecision } from "./useFocusAfterRowDecision";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

function approvalRowAttention(row: PortalApprovalListRow) {
  return decisionRowAttention(row.status, "status");
}

/** The Job Card and proof columns go when this person may read none of the expenses behind the rows. */
function showsExpenseFacts({ has, rows }: Pick<ApprovalsViewProps, "has" | "rows">) {
  return rows ? rows.some((row) => row.expense) : has(P.VIEW_EXPENSES);
}

export function ApprovalsView({
  decideApproval,
  deleteItem,
  filtersActive = false,
  formSavingRowId,
  getExpenseAttachmentUrl,
  has,
  openModal,
  removeApproval,
  rows,
}: ApprovalsViewProps) {
  const { current, openRecord } = useRecordDrawer();
  const { decide, savingAction } = useRowDecisions();
  const { listRef, recoverFocus, watchRow } = useFocusAfterRowDecision(rows);
  const isSaving = (row: PortalApprovalListRow) =>
    row.id === formSavingRowId || savingAction(row.id) !== undefined;
  const today = useActiveLocalReferenceDate(true);
  return (
    <section aria-label="Approvals" className="outline-none" ref={listRef} tabIndex={-1}>
      <SelectableDataTable<PortalApprovalListRow>
        columns={approvalColumns({
          actions: canDecideApprovals(has)
            ? {
                canDelete: has(P.APPROVE_EXPENSES),
                decide,
                decideApproval,
                deleteItem,
                isSaving,
                openModal,
                recoverFocus,
                removeApproval,
                watchRow,
              }
            : undefined,
          getExpenseAttachmentUrl,
          showExpenseFacts: showsExpenseFacts({ has, rows }),
          today,
        })}
        columnsId="approvals"
        compact
        empty="No approvals waiting for you."
        filtersActive={filtersActive}
        isSavingRow={isSaving}
        loadingRows={LOADING_ROWS}
        onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "approval" }, options)}
        openRowId={current?.kind === "approval" ? current.id : null}
        rowAttention={approvalRowAttention}
        rowLabel={(row) => row.requestCode}
        rows={rows}
      />
    </section>
  );
}
