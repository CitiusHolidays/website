"use client";

import { useState } from "react";
import { useFocusAfterDecision } from "@/components/portal/dashboard/useFocusAfterDecision";
import { PortalDisclosureRow } from "@/components/portal/PortalDisclosureRow";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { LeaveViewProps } from "../portalViewTypes";
import { Panel } from "../portalWorkspaceListUi";
import { useRowDecisions } from "../useRowDecisions";
import { LeaveApprovalQueue } from "./LeaveApprovalQueue";
import { LeaveBalancesLoading, LeaveBalancesRowLoading } from "./LeaveBalancesLoading";
import type { LeaveDecisionState } from "./LeaveDecisions";
import { leaveColumns } from "./leaveColumns";
import {
  awayTodaySummary,
  isAwaitingMyApproval,
  istDateKey,
  type LeaveBalanceDisplay,
  type LeaveListRow,
  leaveApprovalActions,
  leaveBalancesForDisplay,
  missingBalancesText,
  namesAwayOn,
  rowsWaitingForApproval,
  sharedBalanceDetail,
} from "./leaveViewModel";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

/** Every request in hand waits above, so the table below has nothing of its own. */
function emptyBelowQueue(filtersActive: boolean) {
  return filtersActive ? "No other requests match." : "No other leave requests.";
}

function AwayToday({ names, partial }: { names: string[]; partial: boolean }) {
  return (
    <p className="text-brand-dark text-sm">
      <span className="font-semibold">Away today</span>
      <span className="text-brand-muted"> · </span>
      {awayTodaySummary(names, { partial })}
    </p>
  );
}

const BALANCES_TITLE = "My leave balances";

function balancesNote(sharedDetail: string) {
  return sharedDetail
    ? `${sharedDetail}, in days, before any pending request is approved. Leave Without Pay has no balance limit.`
    : "Current fiscal-year availability before any pending request is approved.";
}

function BalanceFigures({
  balances,
  sharedDetail,
}: {
  balances: LeaveBalanceDisplay | null;
  sharedDetail: string;
}) {
  if (balances === null) {
    return <LeaveBalancesRowLoading />;
  }
  return (
    <>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-x-4 gap-y-3">
        {balances.shown.map((row) => (
          <div className="min-w-0" key={row.leaveType}>
            <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">
              {row.leaveType}
            </dt>
            <dd className="font-heading font-semibold text-brand-dark text-lg tabular-nums">
              {row.value}
              {sharedDetail ? null : (
                <span className="block font-normal font-sans text-[length:var(--portal-meta-size)] text-brand-muted">
                  {row.detail}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {balances.missing.length > 0 ? (
        <p className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          {missingBalancesText(balances.missing)}
        </p>
      ) : null}
    </>
  );
}

/** `closed`: for a person with requests to approve, who comes to this page for those. */
function LeaveBalances({
  closed,
  leaveBalances,
}: Pick<LeaveViewProps, "leaveBalances"> & { closed: boolean }) {
  const balances = leaveBalancesForDisplay(leaveBalances);
  const sharedDetail = balances ? sharedBalanceDetail(balances.shown) : "";
  const note = balancesNote(sharedDetail);
  const figures = <BalanceFigures balances={balances} sharedDetail={sharedDetail} />;
  return closed ? (
    <PortalDisclosureRow title={BALANCES_TITLE}>
      <p className="mb-3 text-[length:var(--portal-meta-size)] text-brand-muted">{note}</p>
      {figures}
    </PortalDisclosureRow>
  ) : (
    <Panel subtitle={note} title={BALANCES_TITLE}>
      {figures}
    </Panel>
  );
}

/** A request can move to its next approval and stay in the queue, with another button. */
const approvalStage = (row: LeaveListRow) =>
  leaveApprovalActions(row)
    .map((action) => action.key)
    .join();

export function LeaveView({
  rows,
  filtersActive = false,
  access,
  leaveBalances,
  openModal,
  has,
  deleteItem,
  removeLeave,
  decideLeave,
}: LeaveViewProps) {
  const { moreToLoad = false } = usePortalFilterActions();
  const { decide, savingAction } = useRowDecisions();
  const leaveRows: LeaveListRow[] = rows ?? [];
  const today = istDateKey(new Date());
  const canManageLeave = has(P.MANAGE_LEAVE);
  const waiting = rowsWaitingForApproval(leaveRows);
  const { fallbackRef, following, headingRef } = useFocusAfterDecision(waiting, {
    stageOf: approvalStage,
  });
  // Once somebody has had requests here, deciding the last one must not open the balances under them.
  const [approver, setApprover] = useState(false);
  if (waiting.length > 0 && !approver) {
    setApprover(true);
  }
  // A request stands on the page once: in the queue while it waits for this person, else in the table.
  const others = rows && leaveRows.filter((row) => !isAwaitingMyApproval(row));
  const allInQueue = waiting.length > 0 && others?.length === 0;
  const seesOthers =
    canManageLeave || leaveRows.some((row) => row.staffId && row.staffId !== access.staffId);

  const handleLeaveDecision: LeaveDecisionState["onDecide"] = (row, status, action) => {
    const save = () => decideLeave({ leaveId: String(row.id), status });
    return decide({
      action,
      rowId: row.id,
      save: isAwaitingMyApproval(row) ? following(row.id, save) : save,
      successMessage:
        status === "Approved"
          ? `Approval recorded for ${row.staffName}`
          : `Leave rejected for ${row.staffName}`,
    });
  };
  const decisions: LeaveDecisionState = { onDecide: handleLeaveDecision, savingAction };
  const actions = { access, canManageLeave, decisions, deleteItem, openModal, removeLeave };

  return (
    <div className="space-y-4">
      {waiting.length > 0 ? (
        <LeaveApprovalQueue
          actions={actions}
          headingRef={headingRef}
          partial={moreToLoad}
          rows={waiting}
          today={today}
        />
      ) : null}

      {rows && seesOthers ? (
        <AwayToday names={namesAwayOn(leaveRows, today)} partial={moreToLoad || filtersActive} />
      ) : null}

      {/* The requests to decide come first, so what follows them is drawn once they are known. */}
      {rows ? (
        <LeaveBalances closed={approver} leaveBalances={leaveBalances} />
      ) : (
        <LeaveBalancesLoading />
      )}

      {/* Takes the focus when the last request is decided, and the queue with its heading goes. */}
      <section aria-label="Leave requests" className="outline-none" ref={fallbackRef} tabIndex={-1}>
        <SelectableDataTable
          columns={leaveColumns({ ...actions, today })}
          columnsId="employees-on-leave"
          compact
          empty={allInQueue ? emptyBelowQueue(filtersActive) : "No leave records yet."}
          // The matches are in the queue, so "No matches" would be wrong.
          filtersActive={filtersActive && !allInQueue}
          isSavingRow={(row) => savingAction(row.id) !== undefined}
          loadingRows={LOADING_ROWS}
          rows={others}
        />
      </section>
    </div>
  );
}
