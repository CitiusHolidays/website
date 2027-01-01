import { ShortText } from "@/components/portal/ShortText";
import { formatDisplayDate as formatDate } from "@/lib/formatDate";
import { jobCardHolderActions } from "@/lib/portal/jobCardActions";
import { type JobCardOwnerInput, nearDaysToGo } from "@/lib/portal/jobCardListPresentation";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import {
  type ShortTextValue,
  shortDestination,
  shortPersonName,
  shortTravelDates,
} from "@/lib/portal/shortText";
import type { PortalJobCardListRow } from "../../portalViewTypes";
import { StatusBadge, StatusOrWait } from "../../portalWorkspaceListUi";
import { Missing } from "../../queryList/QueryCells";
import { clientCell, SMALL_CELL } from "../../queryList/shortCells";
import { JobCardRowActions, type JobCardRowActionsInput } from "../JobCardRowActions";
import { JobCardTravelBatchesCell } from "../JobCardTravelBatchesCell";

type JobCardColumn = PortalGridColumn<PortalJobCardListRow>;

/**
 * One line that gives way: a grid column of `minmax(0, 1fr)` asks for no width of its own, so the table
 * shrinks this column to its `width` before it scrolls, and the text is cut. A phone card writes it out.
 */
function OneLine({ full, short }: ShortTextValue) {
  return (
    <span className="md:grid md:grid-cols-[minmax(0,1fr)]">
      <span className="md:truncate" title={short === full ? full : undefined}>
        <ShortText full={full} short={short} />
      </span>
    </span>
  );
}

/** The dates on one line, and how near the trip is once it is close. */
function TravelDates({ row, today }: { row: PortalJobCardListRow; today: string }) {
  const dates = shortTravelDates(row.travelStartDate, row.travelEndDate, today);
  if (!dates) {
    return <Missing>TBD</Missing>;
  }
  const toGo = nearDaysToGo(row.travelStartDate, row.travelEndDate, today);
  return (
    <span className="tabular-nums md:whitespace-nowrap">
      <ShortText {...dates} />
      {toGo ? <span className="ml-1.5 whitespace-nowrap text-brand-muted">{toGo}</span> : null}
    </span>
  );
}

const UNASSIGNED = <Missing>Unassigned</Missing>;

function ownerCell(name: string | null | undefined) {
  return name ? <OneLine {...shortPersonName(name)} /> : null;
}

/** Who holds one part of the work. */
function ownerColumn(
  id: string,
  label: string,
  read: (row: PortalJobCardListRow) => string | undefined,
  options: Partial<JobCardColumn> = {}
): JobCardColumn {
  return {
    cellClassName: SMALL_CELL,
    // Wraps only when the columns need the room.
    headerClassName: "leading-4 md:whitespace-normal [&_button]:text-left",
    hideable: true,
    id,
    label,
    render: (row) => ownerCell(read(row)) ?? UNASSIGNED,
    sortValue: read,
    width: 84,
    ...options,
  };
}

function ticketingOwner(row: JobCardOwnerInput) {
  const owner = ownerCell(row.ticketingOwnerName);
  return owner || row.ticketingRequired === false ? owner : UNASSIGNED;
}

/**
 * One fact to a column. What does not fit beside the panel starts hidden. A fact that is not there is
 * null: a dash in the table, no line on the card.
 */
export function jobCardColumns({
  today,
  ...actions
}: JobCardRowActionsInput & {
  /** The viewer's date, YYYY-MM-DD. */
  today: string;
}): JobCardColumn[] {
  return [
    {
      cellClassName: "font-medium tabular-nums",
      id: "job",
      kind: "identity",
      label: "Job code",
      render: (row) => (
        <span className="whitespace-nowrap text-citius-blue md:text-[length:var(--portal-meta-size)]">
          {row.jobCode}
        </span>
      ),
      sortValue: (row) => row.jobCode,
    },
    {
      cellClassName: `font-medium ${SMALL_CELL}`,
      id: "client",
      label: "Client",
      // The client leads a phone card; the code is its first fact.
      mobile: "primary",
      priority: -1,
      render: (row) => clientCell(row.clientName),
      sortValue: (row) => row.clientName,
      // The most that fits beside the other columns at 1440 before the table scrolls sideways.
      width: 128,
    },
    {
      cellClassName: SMALL_CELL,
      hideable: true,
      id: "destination",
      label: "Destination",
      render: (row) =>
        row.destination ? (
          <OneLine {...shortDestination(row.destination)} />
        ) : (
          <Missing>TBD</Missing>
        ),
      sortValue: (row) => row.destination || "",
      width: 92,
    },
    {
      cellClassName: SMALL_CELL,
      hideable: true,
      id: "travel-dates",
      label: "Travel dates",
      render: (row) => <TravelDates row={row} today={today} />,
      sortValue: (row) => row.travelStartDate,
    },
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => (
        <StatusOrWait waiting={actions.isMoving(row) ? "Moving…" : undefined}>
          <StatusBadge domain="jobCard" status={row.status} />
        </StatusOrWait>
      ),
      sortValue: (row) => row.status || "",
    },
    {
      align: "right",
      hideable: true,
      id: "pax",
      label: "Pax",
      render: (row) => row.confirmedPax || null,
      sortValue: (row) => row.confirmedPax,
    },
    ownerColumn("operations-owner", "Ops owner", (row) => row.operationsOwnerName),
    ownerColumn("tour-manager", "Tour Manager", (row) => row.tourManagerName),
    ownerColumn("contracting-owner", "Contracting owner", (row) => row.contractingOwnerName, {
      defaultHidden: true,
    }),
    ownerColumn("ticketing-owner", "Ticketing owner", (row) => row.ticketingOwnerName, {
      defaultHidden: true,
      render: ticketingOwner,
    }),
    {
      defaultHidden: true,
      id: "travel-batches",
      label: "Travel in Series",
      render: (row) => {
        const may = jobCardHolderActions(row, actions.visibility);
        return (
          <JobCardTravelBatchesCell
            canAdd={may.addTravelBatch}
            canEdit={may.editSeries}
            job={row}
            openModal={actions.openModal}
            today={today}
          />
        );
      },
    },
    {
      defaultHidden: true,
      id: "opened",
      label: "Opened",
      render: (row) => formatDate(row.createdAt),
      sortValue: (row) => row.createdAt,
    },
    {
      defaultHidden: true,
      id: "last-edit",
      label: "Last Edit",
      render: (row) =>
        row.lastEditedByName ? `${row.lastEditedByName} · ${formatDate(row.lastEditedAt)}` : null,
      sortValue: (row) => row.lastEditedAt,
    },
    {
      align: "right",
      cellClassName: "[&>div>div]:gap-0! [&>div]:justify-end",
      id: "actions",
      kind: "action",
      label: "Action",
      render: (row) => <JobCardRowActions {...actions} job={row} />,
    },
  ];
}
