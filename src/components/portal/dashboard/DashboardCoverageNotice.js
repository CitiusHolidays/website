"use client";

import { Info } from "lucide-react";
import { formatDataAsOf } from "./utils";

export function shouldShowDashboardCoverageNotice(coverage) {
  if (!coverage) {
    return false;
  }
  if (coverage.complete && coverage.state !== "stale") {
    return false;
  }
  return !coverage.complete || coverage.state === "stale";
}

function coverageNoticeTitle(coverage) {
  if (coverage.state === "stale") {
    return "Totals may be out of date";
  }
  return "Some totals are still updating";
}

function coverageNoticeBody(coverage) {
  if (coverage.state === "stale") {
    return "Refresh to load the latest figures.";
  }
  return "Check back shortly for complete figures.";
}

export function DashboardCoverageNotice({ coverage }) {
  if (!shouldShowDashboardCoverageNotice(coverage)) {
    return null;
  }

  const title = coverageNoticeTitle(coverage);
  const body = coverageNoticeBody(coverage);
  const lastCompletedLabel = formatDataAsOf(coverage.lastCompletedAt);
  const titleId = "dashboard-coverage-notice-title";

  return (
    <div
      aria-labelledby={titleId}
      className="flex gap-2 text-[length:var(--portal-meta-size)] text-brand-muted"
      data-testid="dashboard-coverage-notice"
      role="status"
    >
      <Info aria-hidden className="mt-0.5 shrink-0 text-citius-blue" size={16} />
      <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5">
        <p className="font-medium text-brand-dark" id={titleId}>
          {title}
        </p>
        <p>{body}</p>
        {lastCompletedLabel ? <p>Last fully updated: {lastCompletedLabel}</p> : null}
      </div>
    </div>
  );
}
