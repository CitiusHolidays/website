import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate } from "@/lib/formatDate";
import {
  contractingWaitingSince,
  getContractingAttention,
  isContractingClosed,
} from "@/lib/portal/contractingListPresentation";
import type { PortalGridAttention, PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { queryAttentionColumns } from "@/lib/portal/queryListPresentation";
import { FirstFileCell } from "../FirstFileCell";
import type { ContractingViewProps, PortalQueryListRow } from "../portalViewTypes";
import { isQueryConfirmed, openQueryAttachment } from "../portalWorkspaceListHelpers";
import { JobCardCell, Missing, ProposalDocumentCell } from "../queryList/QueryCells";
import {
  clientCell,
  destinationCell,
  personCell,
  SMALL_CELL,
  travelDatesCell,
} from "../queryList/shortCells";
import { ContractingStatus, ProposalCost, WaitingTime } from "./ContractingCells";
import { ContractingRowMenu } from "./ContractingRowMenu";

export type ContractingRow = PortalQueryListRow & { contractingStageChangedAt?: string | null };
type ContractingColumn = PortalGridColumn<ContractingRow>;

type ContractingColumnsInput = Pick<
  ContractingViewProps,
  | "access"
  | "canAssign"
  | "deleteItem"
  | "getFinalizedPdfUrl"
  | "getQueryAttachmentUrl"
  | "has"
  | "openModal"
  | "removeQuery"
> & {
  lost: boolean;
  /** The viewer's date, YYYY-MM-DD. */
  today: string;
};

/** Where the work stands, in words. Costed means a price is on the proposal, as on Home. */
function workState(row: ContractingRow) {
  const { proposalPreview: proposal } = row;
  return getContractingAttention({
    ...row,
    proposal: proposal && {
      pricingEnteredAt: proposal.costPrice > 0 ? String(proposal.updatedAt) : null,
      status: proposal.status,
    },
  });
}

/** Marks open work only when someone has to act on it. */
export function contractingRowAttention(row: ContractingRow): PortalGridAttention | undefined {
  const state = isContractingClosed(row) ? undefined : workState(row);
  if (!(state?.tone === "warning" || state?.tone === "danger")) {
    return;
  }
  const repeats = ["work-state", ...queryAttentionColumns(state.label)];
  if (state.label.startsWith("Proposal overdue")) {
    // Its reason already counts the days.
    repeats.push("waiting");
  }
  return { ...state, repeats };
}

/** A dated step kept behind the Columns menu. */
function dateColumn(
  id: string,
  label: string,
  read: (row: ContractingRow) => string | null | undefined
): ContractingColumn {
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

/** One fact to a column. What does not fit beside the panel starts hidden. */
export function contractingColumns({
  lost,
  today,
  ...input
}: ContractingColumnsInput): ContractingColumn[] {
  const { getFinalizedPdfUrl, getQueryAttachmentUrl, openModal } = input;
  const waiting: ContractingColumn = {
    id: "waiting",
    label: "Waiting",
    render: (row) => {
      const since = contractingWaitingSince(row);
      return since ? <WaitingTime since={since} today={today} /> : null;
    },
    // By date, so the first click puts the longest wait on top.
    sortValue: contractingWaitingSince,
  };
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
      mobile: "primary",
      priority: -1,
      render: (row) => clientCell(row.clientName),
      sortValue: (row) => row.clientName,
      width: 170,
    },
    {
      // Two lines when one is too short. A shortened place stays on one line, so that one is cut.
      cellClassName: `${SMALL_CELL} md:overflow-hidden md:text-ellipsis md:max-[1600px]:max-w-[110px]`,
      hideable: true,
      id: "destination",
      label: "Destination",
      render: (row) => destinationCell(row.destination),
      sortValue: (row) => row.destination,
      // With the longest status and SPOC beside it, the most that still fits a 1440px window.
      width: 110,
    },
    {
      cellClassName: "tabular-nums",
      hideable: true,
      id: "travel-dates",
      label: "Travel dates",
      render: (row) => travelDatesCell(row, today),
      sortValue: (row) => row.travelStartDate,
    },
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => <ContractingStatus status={row.contractingStatus} />,
      sortValue: (row) => row.contractingStatus,
    },
    ...(lost ? [] : [waiting]),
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
      // On one line the name would take its room from the client, except on a large screen.
      headerClassName: "md:max-[1600px]:whitespace-normal leading-4 [&_button]:text-left",
      id: "contracting-spoc",
      label: "Contracting SPOC",
      maxWidth: 140,
      render: (row) => personCell(row.contractingOwnerName, "Unassigned"),
      sortValue: (row) => row.contractingOwnerName,
    },
    dateColumn("received", "Received", (row) => row.submittedToContractingAt || row.createdAt),
    dateColumn("status-since", "In status since", (row) => row.contractingStageChangedAt),
    dateColumn("confirmed", "Confirmed", (row) => row.confirmedAt),
    {
      defaultHidden: true,
      id: "sales-spoc",
      label: "Sales SPOC",
      render: (row) => row.salesOwnerName || null,
      sortValue: (row) => row.salesOwnerName,
    },
    {
      defaultHidden: true,
      id: "ticketing-scope",
      label: "Ticketing Scope",
      render: (row) => row.ticketingScope || <Missing>Scope pending</Missing>,
      sortValue: (row) => row.ticketingScope,
    },
    {
      hideable: true,
      id: "travel-in-series",
      label: "Travel in Series",
      maxWidth: 220,
      render: (row) =>
        row.travelInBatches
          ? ["Yes", (row.batchingNotes || "").trim()].filter(Boolean).join(" · ")
          : null,
      sortValue: (row) => Boolean(row.travelInBatches),
    },
    {
      defaultHidden: true,
      id: "notes",
      label: "Notes",
      maxWidth: 240,
      render: (row) => row.notes?.trim() || null,
    },
    {
      // A phone card already writes out what needs attention.
      defaultHidden: true,
      id: "work-state",
      label: "Progress",
      maxWidth: 260,
      render: (row) => (isContractingClosed(row) ? null : (workState(row)?.label ?? null)),
      sortValue: (row) => (isContractingClosed(row) ? null : workState(row)?.label),
    },
    {
      // A lost query never gets one.
      defaultHidden: lost,
      hideable: true,
      id: "job-card",
      label: "Job Card",
      render: (row) => (row.salesStatus === "Order Confirmed" ? <JobCardCell row={row} /> : null),
      sortValue: (row) => row.jobCardCode,
    },
    {
      hideable: true,
      id: "itinerary",
      label: "Reference itinerary",
      maxWidth: 220,
      render: ({ attachments = [] }) => {
        const [file] = attachments;
        return file ? (
          <FirstFileCell
            name={file.fileName}
            onOpen={() => openQueryAttachment(file.id, getQueryAttachmentUrl, "query")}
            total={attachments.length}
          />
        ) : null;
      },
    },
    {
      defaultHidden: true,
      id: "proposal-document",
      label: "Proposal doc",
      maxWidth: 220,
      render: ({ proposalDocument }) =>
        proposalDocument?.proposalId ? (
          <ProposalDocumentCell
            getFinalizedPdfUrl={getFinalizedPdfUrl}
            proposal={proposalDocument}
          />
        ) : null,
    },
    {
      align: "right",
      defaultHidden: true,
      id: "proposal-cost",
      label: "Proposal Cost",
      render: (row) => <ProposalCost openModal={openModal} row={row} />,
      sortValue: (row) => row.proposalPreview?.costPrice,
    },
    {
      align: "right",
      defaultHidden: true,
      id: "approx-margin",
      label: "Approx. Margin",
      render: (row) =>
        isQueryConfirmed(row) && row.approxMargin !== null && row.approxMargin !== undefined
          ? formatMoney(row.approxMargin)
          : null,
      sortValue: (row) => (isQueryConfirmed(row) ? row.approxMargin : null),
    },
    {
      id: "action",
      kind: "action",
      label: "Action",
      render: (row) => <ContractingRowMenu {...input} row={row} />,
    },
  ];
}
