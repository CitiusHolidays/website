import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { shouldShowJobCardHandoff } from "@/lib/portal/jobCardHandoffPresentation";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { PortalQueryListRow, QueriesViewProps } from "../portalViewTypes";
import { isQueryConfirmed } from "../portalWorkspaceListHelpers";
import { ItineraryCell, JobCardCell, Missing, ProposalDocumentCell, StageCell } from "./QueryCells";
import { QueryRowMenu } from "./QueryRowMenu";
import { clientCell, destinationCell, personCell, SMALL_CELL, travelDatesCell } from "./shortCells";

type QueryColumn = PortalGridColumn<PortalQueryListRow>;

export type QueryColumnsInput = Pick<
  QueriesViewProps,
  | "access"
  | "deleteItem"
  | "getFinalizedPdfUrl"
  | "getQueryAttachmentUrl"
  | "has"
  | "openModal"
  | "removeQuery"
  | "submitToContracting"
> & {
  lost: boolean;
  /** The viewer's date, YYYY-MM-DD. */
  today: string;
};

function seriesText(row: PortalQueryListRow) {
  if (!row.travelInBatches) {
    return null;
  }
  const notes = (row.batchingNotes || "").trim();
  return notes ? `Yes · ${notes}` : "Yes";
}

/** A dated step kept behind the Columns menu. */
function dateColumn(
  id: string,
  label: string,
  read: (row: PortalQueryListRow) => string | null | undefined
): QueryColumn {
  return {
    defaultHidden: true,
    id,
    label,
    render: (row) => {
      const value = read(row);
      return value ? formatDisplayDate(value) : null;
    },
    sortValue: read,
  };
}

/**
 * One fact to a column. What does not fit beside the panel starts hidden. A fact that is not there is
 * null: a dash in the table, and no line at all on a phone card.
 */
export function queryColumns({ lost, today, ...input }: QueryColumnsInput): QueryColumn[] {
  const { getFinalizedPdfUrl, getQueryAttachmentUrl, has, openModal } = input;
  const canManage = has(P.MANAGE_QUERIES);
  return [
    {
      cellClassName: "font-medium tabular-nums",
      id: "query",
      kind: "identity",
      label: "Query",
      render: (row) => <span className="text-citius-blue">{row.queryCode}</span>,
      sortValue: (row) => row.queryCode,
      width: 108,
    },
    {
      cellClassName: "font-medium",
      id: "client",
      label: "Client",
      maxWidth: 340,
      // The client leads a phone card; the code is its first fact.
      mobile: "primary",
      priority: -1,
      render: (row) => clientCell(row.clientName),
      sortValue: (row) => row.clientName,
      width: 170,
    },
    {
      cellClassName: SMALL_CELL,
      hideable: true,
      id: "destination",
      label: "Destination",
      maxWidth: 170,
      render: (row) => destinationCell(row.destination),
      sortValue: (row) => row.destination,
    },
    {
      cellClassName: "tabular-nums",
      defaultHidden: lost,
      hideable: true,
      id: "travel-dates",
      label: "Travel dates",
      render: (row) => travelDatesCell(row, today),
      sortValue: (row) => row.travelStartDate,
    },
    {
      id: "stage",
      kind: "status",
      label: "Stage",
      render: (row) => <StageCell row={row} today={today} />,
      sortValue: (row) => row.leadStage || "Inquiry",
    },
    ...(lost
      ? [
          {
            hideable: true,
            id: "lost-reason",
            label: "Lost reason",
            maxWidth: 180,
            render: (row) => row.lostReason?.trim() || <Missing>Not given</Missing>,
            sortValue: (row) => row.lostReason,
          } satisfies QueryColumn,
        ]
      : []),
    {
      align: "right",
      hideable: true,
      id: "pax",
      label: "Pax",
      render: (row) => row.paxCount,
      sortValue: (row) => row.paxCount,
    },
    {
      cellClassName: SMALL_CELL,
      hideable: true,
      id: "sales-owner",
      label: "Sales owner",
      maxWidth: 140,
      render: (row) => personCell(row.salesOwnerName, "Unassigned"),
      sortValue: (row) => row.salesOwnerName,
    },
    {
      align: "right",
      defaultHidden: true,
      id: "budget",
      label: "Budget per Person",
      render: (row) => (row.budgetAmount ? formatMoney(row.budgetAmount) : null),
      sortValue: (row) => row.budgetAmount,
    },
    {
      align: "right",
      defaultHidden: true,
      id: "margin",
      label: "Approx. margin",
      render: (row) =>
        isQueryConfirmed(row) && row.approxMargin !== null && row.approxMargin !== undefined
          ? formatMoney(row.approxMargin)
          : null,
      sortValue: (row) => (isQueryConfirmed(row) ? row.approxMargin : null),
    },
    {
      defaultHidden: true,
      id: "ticketing-scope",
      label: "Ticketing scope",
      render: (row) => row.ticketingScope || <Missing>Scope pending</Missing>,
      sortValue: (row) => row.ticketingScope,
    },
    {
      defaultHidden: true,
      id: "series",
      label: "Travel in Series",
      maxWidth: 220,
      render: seriesText,
      sortValue: (row) => Boolean(row.travelInBatches),
    },
    {
      // A lost query never gets one.
      defaultHidden: lost,
      hideable: true,
      id: "job-card",
      label: "Job Card",
      maxWidth: 200,
      render: (row) => (shouldShowJobCardHandoff(row) ? <JobCardCell row={row} /> : null),
      sortValue: (row) => row.jobCardCode,
    },
    {
      hideable: true,
      id: "itinerary",
      label: "Reference itinerary",
      maxWidth: 220,
      render: (row) =>
        canManage || row.attachments?.length ? (
          <ItineraryCell
            getQueryAttachmentUrl={getQueryAttachmentUrl}
            onAdd={() =>
              openModal("queryAttachments", { queryCode: row.queryCode, queryId: String(row.id) })
            }
            row={row}
          />
        ) : null,
    },
    {
      defaultHidden: true,
      id: "proposal-document",
      label: "Proposal document",
      maxWidth: 220,
      render: ({ proposalDocument }) =>
        proposalDocument?.proposalId ? (
          <ProposalDocumentCell
            getFinalizedPdfUrl={getFinalizedPdfUrl}
            proposal={proposalDocument}
          />
        ) : null,
    },
    dateColumn("created", "Created", (row) => row.createdAt),
    dateColumn("submitted", "Submitted", (row) => row.submittedToContractingAt),
    dateColumn("confirmed", "Confirmed", (row) => row.confirmedAt),
    {
      id: "action",
      kind: "action",
      label: "Action",
      render: (row) => <QueryRowMenu {...input} row={row} />,
    },
  ];
}
