"use client";

import { type RefObject, useState } from "react";
import { ShortText } from "@/components/portal/ShortText";
import { LeaveRowActions, type LeaveRowActionsInput } from "./LeaveRowActions";
import { LeaveStage } from "./LeaveStage";
import { type LeaveListRow, leaveDates, leaveDurationText } from "./leaveViewModel";

/** A long queue opens on its first requests, so the list below stays in reach. */
const SHOWN_AT_FIRST = 5;

/** Quiet words about the line before: beside it where the row is stacked, below it in columns. */
function Detail({ children }: { children: string }) {
  return (
    <span className="@3xl:block text-[length:var(--portal-meta-size)] text-brand-muted">
      <span className="@3xl:hidden"> · </span>
      {children}
    </span>
  );
}

function QueueRow({
  actions,
  row,
  today,
}: {
  actions: LeaveRowActionsInput;
  row: LeaveListRow;
  today: string;
}) {
  const dates = leaveDates(row, today);
  const about = [leaveDurationText(row), row.leaveType || "Casual"].filter(Boolean).join(" · ");
  const saving = actions.decisions.savingAction(row.id) !== undefined;
  return (
    <li
      className={`@3xl:col-span-full grid @3xl:grid-cols-subgrid @xl:grid-cols-[minmax(0,1fr)_auto] @3xl:items-center gap-x-6 gap-y-1 py-2.5 ${saving ? "portal-saving" : ""}`}
    >
      <div className="min-w-0">
        <span className="font-medium text-brand-dark text-sm">{row.staffName}</span>
        {row.department ? <Detail>{row.department}</Detail> : null}
      </div>
      <div className="@3xl:col-start-auto @xl:col-start-1 min-w-0">
        <span className="text-brand-dark text-sm tabular-nums">
          {dates ? <ShortText {...dates} /> : null}
        </span>
        <Detail>{about}</Detail>
      </div>
      <div className="@3xl:col-start-auto @xl:col-start-1 min-w-0 text-pretty">
        {row.reason ? <span className="text-brand-dark text-sm">{row.reason}</span> : null}
        <span className="block text-[length:var(--portal-meta-size)] text-brand-muted">
          <LeaveStage row={row} />
        </span>
      </div>
      <div className="@3xl:col-start-auto @xl:col-start-2 @3xl:row-span-1 @xl:row-span-3 @3xl:row-start-auto @xl:row-start-1 flex shrink-0 flex-wrap @xl:flex-nowrap items-center @xl:justify-end gap-2 @xl:self-center max-@xl:pt-1">
        <LeaveRowActions {...actions} row={row} />
      </div>
    </li>
  );
}

export function LeaveApprovalQueue({
  actions,
  headingRef,
  partial,
  rows,
  today,
}: {
  actions: LeaveRowActionsInput;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** More leave is still to load, so the count may grow. */
  partial: boolean;
  rows: LeaveListRow[];
  today: string;
}) {
  const [showAll, setShowAll] = useState(false);
  // One request more is not worth a button.
  const folds = rows.length > SHOWN_AT_FIRST + 1;
  const shown = folds && !showAll ? rows.slice(0, SHOWN_AT_FIRST) : rows;
  const toggle = () => setShowAll((current) => !current);
  return (
    <section aria-labelledby="leave-waiting-heading" className="@container">
      <h2
        className="font-heading font-semibold text-base text-brand-dark focus-visible:outline-none"
        id="leave-waiting-heading"
        ref={headingRef}
        tabIndex={-1}
      >
        Waiting for approval
        <span className="ml-2 font-normal font-sans text-brand-muted text-sm tabular-nums">
          {rows.length}
          {partial ? " loaded so far" : ""}
        </span>
      </h2>
      <ul
        className="mt-2 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1.7fr)_auto] @3xl:gap-x-6 divide-y divide-brand-border border-brand-border border-y"
        id="leave-waiting-list"
      >
        {shown.map((row) => (
          <QueueRow actions={actions} key={row.id} row={row} today={today} />
        ))}
      </ul>
      {folds ? (
        <button
          aria-controls="leave-waiting-list"
          aria-expanded={showAll}
          className="mt-1 min-h-11 font-semibold text-citius-blue text-sm underline-offset-4 hover:underline md:min-h-9"
          onClick={toggle}
          type="button"
        >
          {showAll ? `Show the first ${SHOWN_AT_FIRST}` : `Show all ${rows.length} requests`}
        </button>
      ) : null}
    </section>
  );
}
