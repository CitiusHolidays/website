"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { buildTravellerCountSummary } from "@/lib/portal/travellerSummary";
import type { PortalJobCardOption, PortalTravellerListRow } from "../../portalViewTypes";
import { CountLine } from "../CountLine";

/** Travellers whose Job Card is not known are grouped under this id, which is no filter. */
const NO_JOB_CARD = "unassigned";

interface TravellerCountsProps {
  jobCardFilter: string;
  jobCards: PortalJobCardOption[];
  rows: PortalTravellerListRow[] | undefined;
  setJobCardFilter: (value: string) => void;
}

interface JobTravellerBreakdownRow {
  clientName: string;
  female: number;
  foodBreakdown: string;
  id: string;
  jobCode: string;
  male: number;
  totalPax: number;
}

function buildJobTravellerCountRows(
  rows: PortalTravellerListRow[],
  jobCards: PortalJobCardOption[]
): JobTravellerBreakdownRow[] {
  const jobsById = new Map(jobCards.map((job) => [String(job.id), job]));
  const groups = new Map<
    string,
    { clientName: string; id: string; jobCode: string; rows: PortalTravellerListRow[] }
  >();
  for (const row of rows) {
    const id = row.jobCardId || NO_JOB_CARD;
    const current = groups.get(id) || {
      clientName: row.clientName || jobsById.get(row.jobCardId || "")?.clientName || "-",
      id,
      jobCode: row.jobCode || jobsById.get(row.jobCardId || "")?.jobCode || "Unassigned",
      rows: [],
    };
    current.rows.push(row);
    groups.set(id, current);
  }
  return Array.from(groups.values())
    .map((group) => {
      const summary = buildTravellerCountSummary(group.rows);
      const foodParts: string[] = [];
      for (const row of summary.foodRows) {
        if (row.value > 0) {
          foodParts.push(`${row.label}: ${row.value}`);
        }
      }
      return {
        clientName: group.clientName,
        female: summary.female,
        foodBreakdown: foodParts.join(", ") || "-",
        id: group.id,
        jobCode: group.jobCode,
        male: summary.male,
        totalPax: group.rows.length,
      };
    })
    .sort((a, b) => a.jobCode.localeCompare(b.jobCode));
}

function JobCardBreakdown({
  jobCards,
  rows,
  setJobCardFilter,
}: Pick<TravellerCountsProps, "jobCards" | "setJobCardFilter"> & {
  rows: PortalTravellerListRow[];
}) {
  return (
    <SelectableDataTable<JobTravellerBreakdownRow>
      columns={[
        {
          id: "job",
          kind: "identity",
          label: "Job Card",
          render: (row) =>
            row.id === NO_JOB_CARD ? (
              row.jobCode
            ) : (
              <Button
                aria-label={`Show only ${row.jobCode}`}
                className="min-h-9 whitespace-nowrap font-medium text-citius-blue underline-offset-2 hover:underline max-md:min-h-11"
                onClick={() => setJobCardFilter(row.id)}
                type="button"
              >
                {row.jobCode}
              </Button>
            ),
        },
        { id: "client", label: "Client", maxWidth: 320, render: (row) => row.clientName },
        { align: "right", id: "total-pax", label: "Total Pax", render: (row) => row.totalPax },
        { align: "right", id: "male", label: "Male", render: (row) => row.male },
        { align: "right", id: "female", label: "Female", render: (row) => row.female },
        { id: "food", label: "Food", render: (row) => row.foodBreakdown },
      ]}
      compact
      empty="No job card passenger counts yet."
      rows={buildJobTravellerCountRows(rows, jobCards)}
    />
  );
}

/** Whom the counts cover: never the loaded part as if it were everyone. */
function coverage(
  count: number,
  moreToLoad: boolean,
  jobCode: string | undefined,
  wholeList: "limited" | "loading" | undefined
) {
  const amount = count.toLocaleString("en-IN");
  const people = `${amount} ${count === 1 ? "traveller" : "travellers"}`;
  const where = jobCode ? ` on ${jobCode}` : "";
  if (wholeList === "loading") {
    return `of the ${people} loaded so far${where}, still loading the rest`;
  }
  if (wholeList === "limited") {
    return `of the first ${people}${where}, there are more`;
  }
  return moreToLoad ? `of the ${people} loaded so far${where}` : `of ${people}${where}`;
}

/**
 * Gender and food counts in one line above the list, with the same counts per Job Card a press away.
 * Choosing a Job Card there filters the page, as the Job Card filter does.
 */
export function TravellerCounts({
  rows: loadedRows,
  jobCards,
  jobCardFilter,
  setJobCardFilter,
}: TravellerCountsProps) {
  const [open, setOpen] = useState(false);
  const breakdownId = useId();
  const { moreToLoad = false, pagination } = usePortalFilterActions();
  if (!loadedRows) {
    // Holds the line's place, so the list does not move when the counts arrive.
    return <div aria-hidden className="min-h-9" />;
  }
  if (loadedRows.length === 0) {
    return null;
  }
  const rows = jobCardFilter
    ? loadedRows.filter((row) => row.jobCardId === jobCardFilter)
    : loadedRows;
  const summary = buildTravellerCountSummary(rows);
  const jobCode = jobCards.find((job) => String(job.id) === jobCardFilter)?.jobCode;
  const counts = [
    { label: "Male", value: summary.male },
    { label: "Female", value: summary.female },
    ...summary.foodRows,
  ];
  const toggle = () => setOpen((current) => !current);
  const showBreakdown = open && !jobCardFilter;

  return (
    <div className="space-y-3">
      <CountLine
        action={
          jobCardFilter ? null : (
            <Button
              aria-controls={showBreakdown ? breakdownId : undefined}
              aria-expanded={showBreakdown}
              className="portal-quiet-btn max-md:-ml-2.5"
              onClick={toggle}
              type="button"
            >
              Counts by Job Card
              <ChevronDown aria-hidden className={showBreakdown ? "rotate-180" : ""} size={15} />
            </Button>
          )
        }
        counts={counts}
        label="Passenger count"
        note={coverage(rows.length, moreToLoad, jobCode, pagination?.wholeList)}
      />
      {showBreakdown ? (
        <div id={breakdownId}>
          <JobCardBreakdown jobCards={jobCards} rows={rows} setJobCardFilter={setJobCardFilter} />
        </div>
      ) : null}
    </div>
  );
}
