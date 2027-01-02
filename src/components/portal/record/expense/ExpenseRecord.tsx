"use client";

import { api } from "@convex/_generated/api";
import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { PortalExpenseListRow } from "../../workspace/portalViewTypes";
import { openQueryAttachment } from "../../workspace/portalWorkspaceListHelpers";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { useRowDecisions } from "../../workspace/useRowDecisions";
import { editedLine } from "../editedLine";
import { askedFact } from "../missingFact";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { RecordFileRow, RecordJobCard, RecordRows } from "../RecordParts";
import { MissingFactPrompt, RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import {
  approvalFacts,
  expenseActions,
  expenseChips,
  expenseName,
  missingFacts,
  paymentFacts,
} from "./expenseRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.expense;

/** An expense from the list, or read by itself when the list has not loaded it. */
export function ExpenseRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_EXPENSES);
  const listed: PortalExpenseListRow | undefined = listedRow(workspace.expenses, id);
  const read = useTrackedQuery(
    api.crm.finance.getExpenseListRow,
    readable && !listed ? { expenseId: id } : "skip"
  );
  const expense = useSteadyRow<PortalExpenseListRow>(listed ?? read);
  if (expense === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  return expense ? (
    <ExpenseDocument expense={expense} workspace={workspace} />
  ) : (
    <RecordLoading area={AREA} noun={NOUN} />
  );
}

function ExpenseDocument({
  expense,
  workspace,
}: {
  expense: PortalExpenseListRow;
  workspace: RecordWorkspace;
}) {
  const decisions = useRowDecisions();
  const { kept, main, menu } = expenseActions(expense, workspace, decisions);
  const asked = askedFact([main, ...menu], missingFacts(expense));
  const proof = expense.proofAttachment;
  const name = expenseName(expense);
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={name}
        edited={editedLine(expense.updatedAt)}
        main={main}
        noun={NOUN}
        state={<StatusBadge domain="expense" status={expense.approvalStatus} />}
      />
      <RecordBody>
        <RecordTitle chips={expenseChips(expense)} title={expense.particulars?.trim() || name} />
        <div className="mt-6">
          <MissingFactPrompt asked={asked} />
          <RecordSection
            facts={[
              { id: "category", label: "Category", value: expense.category },
              {
                id: "date",
                label: "Date",
                value: expense.expenseDate ? formatDisplayDate(expense.expenseDate) : "",
              },
              {
                id: "job",
                label: "Job Card",
                value: (
                  <RecordJobCard
                    code={expense.jobCode}
                    id={expense.jobCardId}
                    linked={workspace.has(P.VIEW_JOB_CARDS)}
                  />
                ),
              },
              { id: "tour-manager", label: "Tour Manager", value: expense.tourManagerName },
              ...(expense.notes?.trim()
                ? [{ id: "notes", label: "Notes", value: expense.notes.trim(), wide: true }]
                : []),
            ]}
            title="Expense"
          />
          <RecordSection facts={paymentFacts(expense)} title="Payment" />
          {proof || asked?.id !== "proof" ? (
            <RecordSection title="Proof">
              {proof ? (
                <RecordRows>
                  <RecordFileRow
                    meta="Proof"
                    name={proof.fileName}
                    onOpen={() =>
                      openQueryAttachment(proof.id, workspace.getExpenseAttachmentUrl, "expense")
                    }
                  />
                </RecordRows>
              ) : (
                <p className="text-brand-muted text-sm">No proof yet.</p>
              )}
            </RecordSection>
          ) : null}
          <RecordSection
            facts={approvalFacts(expense)}
            help={kept ? "Once an expense is submitted, it is kept as a record." : undefined}
            title="Approval"
          />
        </div>
      </RecordBody>
    </>
  );
}
