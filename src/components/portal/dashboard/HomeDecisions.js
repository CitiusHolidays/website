"use client";

import {
  decisionFormFields,
  purposeOf,
} from "@/components/portal/workspace/admin/approvalList/approvalFacts";
import { useRowDecisions } from "@/components/portal/workspace/useRowDecisions";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildJobCardHref, buildUrgentViewAllHref } from "@/lib/portal/dashboardLinks";
import { getNotificationHref } from "@/lib/portal/notificationPaths";
import { HomeDetailLink, HomeQueueList, HomeQueueRow, HomeRowActions } from "./HomeQueue";
import { HomeEmptyLine, HomeSection } from "./HomeSection";
import { formatDecisionAmount, formatTotal, HOME_ROWS, waitingText } from "./homeFormat";
import { useFocusAfterDecision } from "./useFocusAfterDecision";

/** The same three choices, words and commands as the Approvals page. */
function ApprovalActions({ approval, decide, decideApproval, openModal, savingAction }) {
  const { id, requestCode } = approval;
  const saving = Boolean(savingAction);
  const approve = () =>
    decide({
      action: "Approve",
      rowId: id,
      save: () => decideApproval({ approvalId: id, status: "Approved" }),
      successMessage: "Approval approved.",
    });
  const openDecision = (approvalStatus) =>
    openModal(
      "approvalDecide",
      decisionFormFields(approval, approvalStatus, formatDecisionAmount(approval))
    );
  const requestDetails = () => openDecision("Needs Info");
  const reject = () => openDecision("Rejected");
  return (
    <HomeRowActions
      main={{
        disabled: saving,
        label: "Approve",
        name: saving ? `Saving ${requestCode}` : `Approve ${requestCode}`,
        onClick: approve,
        saving,
      }}
      more={[
        {
          disabled: saving,
          label: "Request Details",
          name: `Request Details for ${requestCode}`,
          onClick: requestDetails,
        },
        {
          danger: true,
          disabled: saving,
          label: "Reject",
          name: `Reject ${requestCode}`,
          onClick: reject,
        },
      ]}
      name={requestCode}
    />
  );
}

/**
 * The Job Card the money is for, then who asked. The server leaves the number out for a person who
 * may not read the expense, and its id for one who may not open the Job Card.
 */
function DecisionFacts({ approval }) {
  const { jobCard, requestedByName } = approval;
  return (
    <>
      {jobCard?.id ? (
        <HomeDetailLink href={buildJobCardHref(jobCard.id)}>{jobCard.code}</HomeDetailLink>
      ) : (
        jobCard?.code
      )}
      {jobCard && requestedByName ? " · " : null}
      {requestedByName}
    </>
  );
}

export function HomeDecisions({ data, decideApproval, formSavingRowId, has, openModal, today }) {
  const { decide, savingAction } = useRowDecisions();
  const { fallbackRef, following, headingRef } = useFocusAfterDecision(data.rows, {
    savingRowId: formSavingRowId,
  });
  const canDecide = has(P.APPROVE_EXPENSES);
  const decideAndFollow = (decision) =>
    decide({ ...decision, save: following(decision.rowId, decision.save) });

  if (!data.total) {
    return <HomeEmptyLine lineRef={fallbackRef}>No approvals are waiting.</HomeEmptyLine>;
  }
  return (
    <HomeSection
      count={formatTotal(data.total, data.complete)}
      headingRef={headingRef}
      link={{ all: "pending approvals", href: buildUrgentViewAllHref("approvals") }}
      title={canDecide ? "Waiting for your decision" : "Approvals waiting"}
    >
      <HomeQueueList>
        {data.rows.slice(0, HOME_ROWS).map((approval) => (
          <HomeQueueRow
            actions={
              canDecide ? (
                <ApprovalActions
                  approval={approval}
                  decide={decideAndFollow}
                  decideApproval={decideApproval}
                  openModal={openModal}
                  savingAction={savingAction(approval.id)}
                />
              ) : null
            }
            amount={formatDecisionAmount(approval)}
            detail={<DecisionFacts approval={approval} />}
            href={getNotificationHref({ entityId: approval.id, entityType: "approval", title: "" })}
            key={approval.id}
            remark={waitingText(approval.createdAt, today)}
            saving={approval.id === formSavingRowId || savingAction(approval.id) !== undefined}
            title={purposeOf(approval)}
          />
        ))}
      </HomeQueueList>
    </HomeSection>
  );
}
