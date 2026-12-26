"use client";

import { FormNote } from "@/components/portal/PortalModalForm";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { formatCount } from "@/lib/countMessage";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { Badge } from "../portalWorkspaceListUi";

const VISIBLE_GROUPS = 8;

export interface FlightSegmentRow {
  action?: "Add" | "Update";
  airline: string;
  arriveTime?: string;
  dateLabel: string;
  departTime?: string;
  destination: string;
  flightNumber: string;
  id: string;
  origin: string;
  transit?: string;
}

interface FlightSegmentGroup {
  id: string;
  name: string;
  segments: FlightSegmentRow[];
  travelBatchReference?: string;
}

const EXPORT_COLUMNS: PortalGridColumn<FlightSegmentRow>[] = [
  { id: "date", label: "Date", render: (row) => row.dateLabel },
  { id: "flight", label: "Flight", render: (row) => `${row.airline} ${row.flightNumber}` },
  { id: "depart", label: "Depart", render: (row) => `${row.departTime || "-"} ${row.origin}` },
  { id: "arrive", label: "Arrive", render: (row) => `${row.arriveTime || "-"} ${row.destination}` },
];

const IMPORT_COLUMNS: PortalGridColumn<FlightSegmentRow>[] = [
  {
    id: "action",
    label: "Action",
    render: (row) =>
      row.action ? (
        <Badge label={row.action} tone={row.action === "Update" ? "blue" : "green"} />
      ) : (
        "–"
      ),
  },
  ...EXPORT_COLUMNS,
  { id: "transit", label: "Transit", render: (row) => row.transit || "-" },
];

/** The flights of a file or of a Job Card, one table for each group. */
export function FlightSegmentGroups({
  groups,
  showActions = false,
}: {
  groups: FlightSegmentGroup[];
  showActions?: boolean;
}) {
  if (groups.length === 0) {
    return null;
  }
  return (
    <div className="col-span-full min-w-0 space-y-6">
      {groups.length > VISIBLE_GROUPS ? (
        <FormNote>
          Showing the first {VISIBLE_GROUPS} of {groups.length} groups. All of them are included.
        </FormNote>
      ) : null}
      {groups.slice(0, VISIBLE_GROUPS).map((group) => (
        <section className="min-w-0" key={group.id}>
          <h3 className="mb-2 font-medium text-brand-dark text-sm">
            {group.name}
            <span className="font-normal text-brand-muted tabular-nums">
              {group.travelBatchReference ? ` · ${group.travelBatchReference}` : ""} ·{" "}
              {formatCount(group.segments.length, "segment")}
            </span>
          </h3>
          <SelectableDataTable<FlightSegmentRow>
            columns={showActions ? IMPORT_COLUMNS : EXPORT_COLUMNS}
            compact
            empty="No segments in this group."
            rows={group.segments}
          />
        </section>
      ))}
    </div>
  );
}
