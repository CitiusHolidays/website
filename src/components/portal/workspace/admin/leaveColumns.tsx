import { ShortText } from "@/components/portal/ShortText";
import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { StatusBadge } from "../portalWorkspaceListUi";
import { LeaveRowActions, type LeaveRowActionsInput } from "./LeaveRowActions";
import { LeaveStage } from "./LeaveStage";
import { type LeaveListRow, leaveDates, leaveProgressText } from "./leaveViewModel";

function datesCell(row: LeaveListRow, today: string) {
  const dates = leaveDates(row, today);
  return dates && dates.short !== dates.full ? <ShortText {...dates} /> : dates?.full;
}

/**
 * One fact to a column. The department starts hidden beside the panel, and so does the end date, which
 * Dates already says: switched on, it gives the whole date and sorts by it.
 * A fact that is not there is null: a dash in the table, no line on the card.
 */
export function leaveColumns({
  today,
  ...actions
}: LeaveRowActionsInput & { today: string }): PortalGridColumn<LeaveListRow>[] {
  return [
    {
      cellClassName: "font-medium",
      id: "employee-name",
      kind: "identity",
      label: "Employee",
      maxWidth: 176,
      render: (row) => row.staffName,
      sortValue: (row) => row.staffName || "",
    },
    {
      defaultHidden: true,
      id: "department",
      label: "Department",
      render: (row) => row.department || null,
      sortValue: (row) => row.department || "",
      width: 104,
    },
    {
      id: "leave-type",
      label: "Leave type",
      render: (row) => row.leaveType || "Casual",
      sortValue: (row) => row.leaveType || "Casual",
      width: 88,
    },
    {
      cellClassName: "tabular-nums",
      id: "start-date",
      label: "Dates",
      render: (row) => datesCell(row, today),
      sortValue: (row) => row.startDate,
    },
    {
      cellClassName: "tabular-nums",
      defaultHidden: true,
      id: "end-date",
      label: "End date",
      render: (row) => formatDisplayDate(row.endDate),
      sortValue: (row) => row.endDate,
    },
    {
      hideable: true,
      id: "reason",
      label: "Reason",
      render: (row) => row.reason || null,
      width: 140,
    },
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => <StatusBadge domain="leave" status={row.status} />,
      sortValue: (row) => row.status || "",
    },
    {
      hideable: true,
      id: "progress",
      label: "Progress",
      render: (row) => (leaveProgressText(row) ? <LeaveStage row={row} /> : null),
      sortValue: leaveProgressText,
      width: 190,
    },
    {
      id: "action",
      kind: "action",
      label: "Action",
      render: (row) => <LeaveRowActions {...actions} row={row} />,
    },
  ];
}
