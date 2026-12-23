"use client";

import { ShortText } from "@/components/portal/ShortText";
import { LeaveStage } from "@/components/portal/workspace/admin/LeaveStage";
import {
  leaveApprovalActions,
  leaveDurationText,
} from "@/components/portal/workspace/admin/leaveViewModel";
import { useRowDecisions } from "@/components/portal/workspace/useRowDecisions";
import { buildDashboardListUrl } from "@/lib/portal/dashboardLinks";
import { getNotificationHref } from "@/lib/portal/notificationPaths";
import { shortTravelDates } from "@/lib/portal/shortText";
import { HomeQueueList, HomeQueueRow, HomeRowActions } from "./HomeQueue";
import { HomeEmptyLine, HomeSection } from "./HomeSection";
import { formatTotal, HOME_ROWS, waitingText } from "./homeFormat";
import { useFocusAfterDecision } from "./useFocusAfterDecision";

const leaveList = (status) =>
  buildDashboardListUrl({ listFilters: { status }, view: "employees-on-leave" });

const factsText = (facts) => facts.filter(Boolean).join(" · ");

/** An approval can move a request to its next stage, which has other buttons. */
const decisionStage = (row) =>
  leaveApprovalActions(row)
    .map((action) => action.key)
    .join();

/** The same words and command as the Leave page: the next stage as a button, the rest in the menu. */
function LeaveActions({ decide, decideLeave, row, savingAction }) {
  const { id, staffName } = row;
  const saving = Boolean(savingAction);
  const approve = () =>
    decide({
      action: "Approve",
      rowId: id,
      save: () => decideLeave({ leaveId: id, status: "Approved" }),
      successMessage: `Approval recorded for ${staffName}`,
    });
  const reject = () =>
    decide({
      action: "Reject",
      rowId: id,
      save: () => decideLeave({ leaveId: id, status: "Rejected" }),
      successMessage: `Leave rejected for ${staffName}`,
    });
  const [main, ...otherStages] = leaveApprovalActions(row).map(({ label }) => ({
    disabled: saving,
    label,
    name: saving ? `Saving leave for ${staffName}` : `${label} for ${staffName}`,
    onClick: approve,
  }));
  const more = row.canReject
    ? [
        ...otherStages,
        {
          danger: true,
          disabled: saving,
          label: "Reject",
          name: `Reject for ${staffName}`,
          onClick: reject,
        },
      ]
    : otherStages;
  return (
    <HomeRowActions main={main && { ...main, saving }} more={more} name={`leave of ${staffName}`} />
  );
}

/** "27 – 29 Dec · 3 days", with the whole dates behind it. */
function LeaveDays({ row, today }) {
  const duration = leaveDurationText(row);
  return (
    <>
      <ShortText {...shortTravelDates(row.startDate, row.endDate, today)} />
      {duration ? ` · ${duration}` : null}
    </>
  );
}

function decidableNote({ complete, decidable, total }) {
  if (decidable === total) {
    return "";
  }
  return decidable
    ? `${formatTotal(decidable, complete)} ready for your decision, shown first.`
    : "None is ready for your decision yet.";
}

export function HomeLeave({ data, decideLeave, today }) {
  const { decide, savingAction } = useRowDecisions();
  const { fallbackRef, following, headingRef } = useFocusAfterDecision(data.rows, {
    stageOf: decisionStage,
  });
  const decideAndFollow = (decision) =>
    decide({ ...decision, save: following(decision.rowId, decision.save) });

  if (!data.total) {
    return <HomeEmptyLine lineRef={fallbackRef}>No leave is waiting for a decision.</HomeEmptyLine>;
  }
  return (
    <HomeSection
      count={formatTotal(data.total, data.complete)}
      headingRef={headingRef}
      link={{ all: "pending leave", href: leaveList("Pending") }}
      note={decidableNote(data)}
      title="Leave waiting for a decision"
    >
      <HomeQueueList>
        {data.rows.slice(0, HOME_ROWS).map((row) => (
          <HomeQueueRow
            actions={
              row.canReject || decisionStage(row) ? (
                <LeaveActions
                  decide={decideAndFollow}
                  decideLeave={decideLeave}
                  row={row}
                  savingAction={savingAction(row.id)}
                />
              ) : null
            }
            amount={<LeaveDays row={row} today={today} />}
            detail={factsText([row.leaveType, row.department, row.reason])}
            href={getNotificationHref({ entityId: row.id, entityType: "leave", title: "" })}
            key={row.id}
            remark={decisionStage(row) ? waitingText(row.createdAt, today) : null}
            saving={savingAction(row.id) !== undefined}
            stage={decisionStage(row) ? null : <LeaveStage row={row} />}
            title={row.staffName}
          />
        ))}
      </HomeQueueList>
    </HomeSection>
  );
}

const isAwayOn = (row, day) => row.startDate <= day && row.endDate >= day;

/** Approved leave that touches this week, Monday to Sunday. */
export function HomeAway({ data, today }) {
  if (!data.total) {
    return <HomeEmptyLine>No one is on approved leave this week.</HomeEmptyLine>;
  }
  const people = new Set(data.rows.map((row) => row.staffId)).size;
  return (
    <HomeSection
      count={formatTotal(data.total, data.complete)}
      link={{ all: "approved leave", href: leaveList("Approved") }}
      note={data.total > people ? `The first ${people} are shown.` : ""}
      title="Away this week"
    >
      <ul className="mt-2 divide-y divide-brand-border">
        {data.rows.map((row) => (
          <li
            className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 gap-y-0.5 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_6rem]"
            key={row.id}
          >
            <span className="font-medium text-brand-dark">{row.staffName}</span>
            <span className="text-brand-dark tabular-nums max-sm:order-1">
              <ShortText {...shortTravelDates(row.startDate, row.endDate, today)} />
            </span>
            <span className="text-brand-muted max-sm:order-1 max-sm:text-end">{row.leaveType}</span>
            <span className="text-end text-[length:var(--portal-meta-size)] text-brand-muted">
              {isAwayOn(row, today) ? "Away today" : ""}
            </span>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
