"use client";

import { api } from "@convex/_generated/api";
import Link from "next/link";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { isExpenseClosed } from "../../workspace/admin/approvalList/approvalFacts";
import type { PortalApprovalListRow } from "../../workspace/portalViewTypes";
import { openQueryAttachment } from "../../workspace/portalWorkspaceListHelpers";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { useActiveLocalReferenceDate } from "../../workspace/usePortalReferenceClock";
import { useRowDecisions } from "../../workspace/useRowDecisions";
import { editedLine } from "../editedLine";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { RecordFileRow, RecordRows } from "../RecordParts";
import { RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import {
  approvalActions,
  approvalChips,
  approvalTitle,
  canReadApproval,
  decisionFacts,
  requestFacts,
} from "./approvalRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.approval;
const NO_ACCESS = <span className="text-brand-muted">No access</span>;

/** An approval request from the list, or read by itself when the list has not loaded it. */
export function ApprovalRecord({ id, workspace }: RecordDocumentProps) {
  const readable = canReadApproval(workspace);
  const listed: PortalApprovalListRow | undefined = listedRow(workspace.approvals, id);
  const read = useTrackedQuery(
    api.crm.approvals.getListRow,
    readable && !listed ? { approvalId: id } : "skip"
  );
  const approval = useSteadyRow<PortalApprovalListRow>(listed ?? read);
  if (approval === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  return approval ? (
    <ApprovalDocument approval={approval} workspace={workspace} />
  ) : (
    <RecordLoading area={AREA} noun={NOUN} />
  );
}

function ApprovalDocument({
  approval,
  workspace,
}: {
  approval: PortalApprovalListRow;
  workspace: RecordWorkspace;
}) {
  const decisions = useRowDecisions();
  const today = useActiveLocalReferenceDate(true);
  const { main, menu } = approvalActions(approval, workspace, decisions);
  const decision = decisionFacts(approval);
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={approval.requestCode}
        edited={editedLine(approval.updatedAt)}
        main={main}
        noun={NOUN}
        state={<StatusBadge domain="approval" status={approval.status} />}
      />
      <RecordBody>
        <RecordTitle chips={approvalChips(approval)} title={approvalTitle(approval)} />
        <div className="mt-6">
          <RecordSection facts={requestFacts(approval, today)} title="Request" />
          <ApprovalExpense approval={approval} workspace={workspace} />
          {decision.length > 0 ? <RecordSection facts={decision} title="Decision" /> : null}
        </div>
      </RecordBody>
    </>
  );
}

/** The expense behind the request, as far as this person may read it. */
function ApprovalExpense({
  approval,
  workspace,
}: {
  approval: PortalApprovalListRow;
  workspace: RecordWorkspace;
}) {
  const { entityId, expense } = approval;
  const proof = expense?.proofAttachment;
  if (!expense) {
    return isExpenseClosed(approval) ? (
      <RecordSection
        facts={[
          { id: "job", label: "Job Card", value: NO_ACCESS },
          { id: "proof", label: "Proof", value: NO_ACCESS },
        ]}
        title="Expense"
      />
    ) : null;
  }
  return (
    <RecordSection
      action={
        entityId && workspace.has(P.VIEW_EXPENSES) ? (
          <Link
            className="portal-quiet-btn"
            href={`/portal/expenses?open=expense&id=${encodeURIComponent(entityId)}`}
            prefetch={false}
          >
            Open expense
          </Link>
        ) : null
      }
      facts={[
        { id: "job", label: "Job Card", value: expense.jobCode },
        ...(proof ? [] : [{ id: "proof", label: "Proof", value: "" }]),
        { id: "particulars", label: "Particulars", value: expense.particulars?.trim(), wide: true },
      ]}
      title="Expense"
    >
      {proof ? (
        <div className="mt-3.5">
          <RecordRows>
            <RecordFileRow
              meta="Proof"
              name={proof.fileName}
              onOpen={() =>
                openQueryAttachment(proof.id, workspace.getExpenseAttachmentUrl, "expense")
              }
            />
          </RecordRows>
        </div>
      ) : null}
    </RecordSection>
  );
}
