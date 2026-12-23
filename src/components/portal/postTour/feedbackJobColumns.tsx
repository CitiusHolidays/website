import { Badge } from "@/components/portal/workspace/portalWorkspaceListUi";
import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { FeedbackJob } from "./PostTourFeedbackView";

export type FeedbackJobRow = FeedbackJob & { id: string };

export const feedbackJobLabel = (row: FeedbackJobRow) => `${row.jobCode}, ${row.clientName}`;

/** "01/10/2026 to 04/10/2026", or an empty text when the Job Card has no dates. */
export function jobDates({ travelEndDate, travelStartDate }: FeedbackJob) {
  if (!travelStartDate) {
    return "";
  }
  return `${formatDisplayDate(travelStartDate)}${travelEndDate ? ` to ${formatDisplayDate(travelEndDate)}` : ""}`;
}

export const FEEDBACK_JOB_COLUMNS: PortalGridColumn<FeedbackJobRow>[] = [
  {
    cellClassName: "font-medium whitespace-nowrap",
    id: "job-card",
    kind: "identity",
    label: "Job Card",
    render: (row) => row.jobCode,
    sortValue: (row) => row.jobCode,
  },
  {
    id: "client",
    label: "Client",
    maxWidth: 260,
    render: (row) => row.clientName,
    sortValue: (row) => row.clientName,
  },
  {
    hideable: true,
    id: "destination",
    label: "Destination",
    render: (row) => row.destination || null,
    sortValue: (row) => row.destination,
    width: 128,
  },
  {
    hideable: true,
    id: "dates",
    label: "Dates",
    render: (row) =>
      row.travelStartDate ? (
        <span className="block whitespace-nowrap tabular-nums">
          <span className="block leading-5">{formatDisplayDate(row.travelStartDate)}</span>
          {row.travelEndDate ? (
            <span className="block text-[length:var(--portal-meta-size)] text-brand-muted leading-4">
              to {formatDisplayDate(row.travelEndDate)}
            </span>
          ) : null}
        </span>
      ) : null,
    sortValue: (row) => row.travelStartDate,
  },
  {
    hideable: true,
    id: "assigned",
    kind: "status",
    label: "Assignment",
    render: (row) => (row.canCompose ? <Badge label="Assigned to you" tone="blue" /> : null),
    sortValue: (row) => (row.canCompose ? 0 : 1),
  },
];
