"use client";

import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { estimateRoomCount, withSelectedJobCard } from "../portalOperationsHelpers";
import type {
  PortalJobCardOption,
  PortalPaginationSlice,
  PortalRoomCountSummary,
} from "../portalViewTypes";
import { DashboardSectionHeading } from "../portalWorkspaceListUi";
import { CountLine } from "./CountLine";

export interface RoomCountViewProps {
  filtersActive?: boolean;
  jobCardFilter: string;
  jobCards: PortalJobCardOption[];
  pagination?: PortalPaginationSlice;
  setJobCardFilter: (value: string) => void;
  summary?: PortalRoomCountSummary;
}

interface RoomTypeCountRow {
  assignments: number;
  estimatedRooms: number;
  id: string;
  roomType: string;
}

type JobRoomBreakdownRow = NonNullable<PortalRoomCountSummary["jobBreakdown"]>[number] & {
  estimatedRooms: number;
  roomBreakdown: string;
};

function count(value: number) {
  return value.toLocaleString("en-IN");
}

function roomTypeCountRows(summary: PortalRoomCountSummary | undefined): RoomTypeCountRow[] {
  return (summary?.roomTypes || []).map((row) => ({
    ...row,
    estimatedRooms: estimateRoomCount(row.roomType, row.assignments),
    id: row.roomType,
  }));
}

/** The per-Job-Card rows; none while one Job Card is selected. */
function jobRoomBreakdownRows(
  summary: PortalRoomCountSummary | undefined,
  jobCardFilter: string
): JobRoomBreakdownRow[] {
  if (jobCardFilter) {
    return [];
  }
  return (summary?.jobBreakdown || []).map((row) => ({
    ...row,
    estimatedRooms: row.roomTypes.reduce(
      (sum, roomType) => sum + estimateRoomCount(roomType.roomType, roomType.assignments),
      0
    ),
    roomBreakdown: row.roomTypes
      .map((roomType) => `${roomType.roomType}: ${roomType.assignments}`)
      .join(", "),
  }));
}

/** Explains that the Job Card Breakdown covers only the loaded set, and offers to load more. */
function PartialBreakdownNotice({
  pagination,
  scope,
}: {
  pagination?: PortalPaginationSlice;
  scope?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-brand-muted text-sm">
      <p className="min-w-0 max-w-prose">
        {scope === "all-visible"
          ? "The breakdown covers only the Job Cards loaded so far. The counts above cover them all."
          : "The breakdown and the counts above cover only the Job Cards loaded so far."}
      </p>
      {pagination?.canLoadMore ? (
        <Button
          className="portal-small-btn max-md:min-h-11"
          disabled={pagination.isLoadingMore}
          onClick={pagination.loadMore}
          type="button"
        >
          {pagination.isLoadingMore ? "Loading…" : "Load more Job Cards"}
        </Button>
      ) : null}
    </div>
  );
}

function JobCardBreakdown({
  rows,
  setJobCardFilter,
}: Pick<RoomCountViewProps, "setJobCardFilter"> & { rows: JobRoomBreakdownRow[] }) {
  return (
    <SelectableDataTable<JobRoomBreakdownRow>
      columns={[
        {
          id: "job",
          kind: "identity",
          label: "Job Card",
          render: (row) => (
            <Button
              aria-label={`Show only ${row.jobCode}`}
              className="min-h-9 whitespace-nowrap font-medium text-citius-blue underline-offset-2 hover:underline max-md:min-h-11"
              onClick={() => setJobCardFilter(String(row.id))}
              type="button"
            >
              {row.jobCode}
            </Button>
          ),
          sortValue: (row) => row.jobCode,
        },
        {
          id: "client",
          label: "Client",
          maxWidth: 280,
          render: (row) => row.clientName || null,
          sortValue: (row) => row.clientName || "",
        },
        {
          align: "right",
          id: "rooming-rows",
          label: "Rooming Rows",
          render: (row) => count(row.assignments),
          sortValue: (row) => row.assignments,
        },
        {
          align: "right",
          id: "est-rooms",
          label: "Est. Rooms",
          render: (row) => count(row.estimatedRooms),
          sortValue: (row) => row.estimatedRooms,
        },
        {
          id: "room-types",
          label: "Room Types",
          maxWidth: 360,
          render: (row) => row.roomBreakdown || null,
        },
      ]}
      compact
      empty="No job card room counts yet."
      rows={rows}
    />
  );
}

const ROOM_TYPE_COLUMNS: PortalGridColumn<RoomTypeCountRow>[] = [
  { id: "room-type", kind: "identity", label: "Room Type", render: (row) => row.roomType },
  {
    align: "right",
    id: "rooming-rows",
    label: "Rooming Rows",
    render: (row) => count(row.assignments),
  },
  {
    align: "right",
    id: "estimated-rooms",
    label: "Estimated Rooms",
    render: (row) => count(row.estimatedRooms),
  },
];

/** What the two totals cover, in the summary's own terms. */
function totalsNote(
  summary: PortalRoomCountSummary,
  selectedJob: PortalJobCardOption | undefined,
  datesChosen: boolean
) {
  if (selectedJob) {
    const client = selectedJob.clientName ? ` · ${selectedJob.clientName}` : "";
    return `Showing room count for ${selectedJob.jobCode}${client}`;
  }
  // A page of Job Cards that is the last one holds every Job Card this person can open.
  const coversAll = summary.scope === "all-visible" || summary.breakdownComplete;
  const records = coversAll
    ? "of all records available to your role"
    : "of the Job Cards loaded so far";
  return datesChosen ? `${records}, in the chosen dates` : records;
}

export function RoomCountView({
  filtersActive = false,
  summary,
  jobCards,
  jobCardFilter,
  pagination,
  setJobCardFilter,
}: RoomCountViewProps) {
  const { rowsUpdating } = usePortalFilterActions();
  const selectedJob = withSelectedJobCard(jobCards, jobCardFilter, summary?.jobBreakdown)?.find(
    (job) => String(job.id) === jobCardFilter
  );
  const roomTypeRows = roomTypeCountRows(summary);
  const totalAssignments = summary?.totalAssignments ?? 0;
  const totalEstimatedRooms = roomTypeRows.reduce((sum, row) => sum + row.estimatedRooms, 0);
  const jobBreakdownRows = jobRoomBreakdownRows(summary, jobCardFilter);

  return (
    <div className={`space-y-4 ${rowsUpdating ? "portal-waiting" : ""}`}>
      {summary ? (
        <CountLine
          counts={[
            { label: "Rooming rows", value: count(totalAssignments) },
            { label: "Est. rooms", value: count(totalEstimatedRooms) },
          ]}
          label="Room count"
          note={totalsNote(summary, selectedJob, filtersActive && !jobCardFilter)}
        />
      ) : (
        // Holds the line's place, so the table does not move when the counts arrive.
        <div aria-hidden className="min-h-9" />
      )}

      {summary && !summary.complete ? (
        <p className="text-portal-attention text-sm" role="status">
          Room Count aggregates are preparing. Counts will appear after the bounded reconciliation
          finishes.
        </p>
      ) : null}

      <div className="max-w-2xl">
        <SelectableDataTable<RoomTypeCountRow>
          columns={ROOM_TYPE_COLUMNS}
          compact
          empty="No rooming rows found for this job card."
          filtersActive={filtersActive}
          rows={summary && roomTypeRows}
        />
      </div>

      {!jobCardFilter && (jobBreakdownRows.length > 0 || summary?.breakdownComplete === false) ? (
        <section className="space-y-3 pt-2">
          <DashboardSectionHeading title="Job Card Breakdown" />
          {summary?.breakdownComplete === false ? (
            <PartialBreakdownNotice pagination={pagination} scope={summary.scope} />
          ) : null}
          {jobBreakdownRows.length > 0 ? (
            <JobCardBreakdown rows={jobBreakdownRows} setJobCardFilter={setJobCardFilter} />
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
