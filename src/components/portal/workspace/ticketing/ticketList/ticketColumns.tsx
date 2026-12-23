import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type {
  PortalJobCardOption,
  PortalTicketListRow,
  TicketsViewProps,
} from "../../portalViewTypes";
import { StatusBadge } from "../../portalWorkspaceListUi";
import { Missing } from "../../queryList/QueryCells";
import { PnrWithFlight } from "./PnrCode";
import { TicketRowMenu } from "./TicketRowMenu";
import { flightOf, jobCardsById, ticketTravelDate } from "./ticketFacts";

type TicketColumn = PortalGridColumn<PortalTicketListRow>;

/** A plain fact kept behind the Columns menu. */
function hiddenColumn(
  id: string,
  label: string,
  read: (row: PortalTicketListRow) => string | undefined,
  maxWidth?: number
): TicketColumn {
  return {
    defaultHidden: true,
    id,
    label,
    maxWidth,
    render: (row) => read(row) || null,
    sortValue: read,
  };
}

function travelDateColumn(jobCards: PortalJobCardOption[]): TicketColumn {
  const jobsById = jobCardsById(jobCards);
  return {
    hideable: true,
    id: "travel-date",
    label: "Travel date",
    render: (row) => {
      const { date, instead } = ticketTravelDate(row, jobsById);
      if (date) {
        return <span className="whitespace-nowrap tabular-nums">{formatDisplayDate(date)}</span>;
      }
      return instead ? <Missing>{instead}</Missing> : null;
    },
    sortValue: (row) => ticketTravelDate(row, jobsById).date || "",
  };
}

/** One fact to a column; what does not fit beside the panel starts hidden. */
export function ticketColumns({
  deleteItem,
  has,
  jobCards,
  openModal,
  removeTicket,
}: Pick<
  TicketsViewProps,
  "deleteItem" | "has" | "jobCards" | "openModal" | "removeTicket"
>): TicketColumn[] {
  const canManage = has(P.MANAGE_TICKETING);
  return [
    {
      id: "traveller",
      kind: "identity",
      label: "Traveller",
      maxWidth: 200,
      render: (row) =>
        row.travellerName ? (
          <span className="block font-medium md:truncate" title={row.travellerName}>
            {row.travellerName}
          </span>
        ) : (
          <Missing>Unassigned</Missing>
        ),
      sortValue: (row) => row.travellerName || "",
    },
    {
      id: "job",
      label: "Job Card",
      render: (row) => row.jobCode || null,
      sortValue: (row) => row.jobCode || "",
    },
    {
      id: "ticket",
      label: "Ticket number",
      render: (row) =>
        row.ticketNumber ? (
          <span className="whitespace-nowrap tabular-nums">{row.ticketNumber}</span>
        ) : null,
      sortValue: (row) => row.ticketNumber || "",
    },
    {
      hideable: true,
      id: "pnr",
      label: "PNR",
      maxWidth: 224,
      render: (row) =>
        row.pnrCode ? <PnrWithFlight code={row.pnrCode} flight={flightOf(row)} /> : null,
      sortValue: (row) => row.pnrCode || "",
      width: 184,
    },
    ...(jobCards ? [travelDateColumn(jobCards)] : []),
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => <StatusBadge domain="ticketing" status={row.ticketStatus} />,
      sortValue: (row) => row.ticketStatus || "",
    },
    hiddenColumn("type", "Type", (row) => row.ticketType),
    hiddenColumn("class", "Class", (row) => row.cabinClass || "Economy"),
    hiddenColumn("seat", "Seat", (row) => row.seatNumber || row.seatPreference),
    hiddenColumn(
      "travel-batch",
      "Travel in Series",
      (row) => row.travelBatchReference || row.travelBatchCode,
      200
    ),
    ...(canManage
      ? [
          {
            id: "action",
            kind: "action",
            label: "Action",
            render: (row) => (
              <TicketRowMenu
                deleteItem={deleteItem}
                openModal={openModal}
                removeTicket={removeTicket}
                row={row}
              />
            ),
          } satisfies TicketColumn,
        ]
      : []),
  ];
}
