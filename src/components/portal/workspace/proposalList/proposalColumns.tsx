import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import {
  getProposalAttention,
  proposalBadgeStatus,
  proposalWorkflowLabel,
} from "@/lib/portal/proposalListPresentation";
import { FirstFileCell } from "../FirstFileCell";
import type { PortalProposalListRow, ProposalsViewProps } from "../portalViewTypes";
import { openFinalizedProposalPdf, openQueryAttachment } from "../portalWorkspaceListHelpers";
import { StatusBadge } from "../portalWorkspaceListUi";
import { clientCell, personCell, SMALL_CELL } from "../queryList/shortCells";
import { LinkedQueries } from "./LinkedQueries";
import { linkedQueryCount } from "./linkedQueryPreview";
import { ProposalRowMenu } from "./ProposalRowMenu";

type ProposalColumn = PortalGridColumn<PortalProposalListRow>;

type ProposalColumnsInput = Pick<
  ProposalsViewProps,
  | "deleteItem"
  | "getFinalizedPdfUrl"
  | "getProposalAttachmentUrl"
  | "openModal"
  | "removeProposal"
  | "sendProposalToSales"
> & { canManage: boolean };

function dateColumn(
  id: string,
  label: string,
  read: (row: PortalProposalListRow) => string | null | undefined
): ProposalColumn {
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

/** A price per person kept behind the Columns menu. Zero means it was never entered. */
function priceColumn(
  id: string,
  label: string,
  read: (row: PortalProposalListRow) => number | undefined
): ProposalColumn {
  return {
    align: "right",
    defaultHidden: true,
    id,
    label,
    render: (row) => {
      const value = read(row);
      return value ? formatMoney(value) : null;
    },
    sortValue: (row) => read(row) || null,
  };
}

/** One fact to a column. What does not fit beside the panel starts hidden. */
export function proposalColumns({
  getFinalizedPdfUrl,
  getProposalAttachmentUrl,
  ...actions
}: ProposalColumnsInput): ProposalColumn[] {
  return [
    {
      cellClassName: "font-medium tabular-nums",
      id: "proposal",
      kind: "identity",
      label: "Proposal",
      render: (row) => <span className="text-citius-blue">{row.proposalCode}</span>,
      sortValue: (row) => row.proposalCode,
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
    // Before the wider facts, so the pinned Action column cannot cover the price on a narrow window.
    {
      align: "right",
      id: "selling",
      label: "Selling/Pax",
      mobileLabel: "Selling Price per Person",
      render: (row) => (row.sellingPrice ? formatMoney(row.sellingPrice) : null),
      sortValue: (row) => row.sellingPrice || null,
    },
    {
      hideable: true,
      id: "linked-queries",
      label: "Queries",
      mobileLabel: "Linked Queries",
      render: (row) => <LinkedQueries row={row} />,
      sortValue: linkedQueryCount,
    },
    {
      cellClassName: "tabular-nums",
      hideable: true,
      id: "job-card",
      label: "Job Card",
      render: (row) => row.jobCodes?.join(", ") || null,
      sortValue: (row) => row.jobCodes?.[0],
    },
    {
      // A paragraph, which the record shows whole.
      defaultHidden: true,
      id: "itinerary",
      label: "Itinerary",
      render: (row) => row.itinerarySummary?.trim() || null,
      sortValue: (row) => row.itinerarySummary,
      width: 150,
    },
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => (
        <StatusBadge
          domain="proposal"
          label={proposalWorkflowLabel(row)}
          status={proposalBadgeStatus(row)}
        />
      ),
      sortValue: (row) => proposalWorkflowLabel(row),
    },
    {
      cellClassName: SMALL_CELL,
      hideable: true,
      id: "prepared-by",
      label: "Prepared by",
      maxWidth: 140,
      render: (row) => personCell(row.preparedBy, "Not recorded"),
      sortValue: (row) => row.preparedBy,
    },
    dateColumn("created", "Created", (row) => row.createdAt),
    dateColumn("sent", "Sales Handoff", (row) => row.sentToSalesAt),
    dateColumn("client-sent", "Client Delivery", (row) => row.sentToClientAt),
    priceColumn("cost-price", "Cost Price per person", (row) => row.costPrice),
    priceColumn("land", "Land/Pax", (row) => row.landCostPerPax),
    priceColumn("airfare", "Airfare/Pax", (row) => row.airfarePerPax),
    priceColumn("visa", "Visa/Pax", (row) => row.visaCostPerPax),
    {
      align: "right",
      defaultHidden: true,
      id: "tax",
      label: "Tax",
      render: ({ taxRate }) => (taxRate === null || taxRate === undefined ? null : `${taxRate}%`),
      sortValue: (row) => row.taxRate,
    },
    {
      defaultHidden: true,
      id: "last-edit",
      label: "Last Edit",
      render: (row) =>
        row.lastEditedByName
          ? `${row.lastEditedByName} · ${row.lastEditedAt ? formatDisplayDate(row.lastEditedAt) : "-"}`
          : null,
      sortValue: (row) => row.lastEditedAt,
    },
    {
      align: "right",
      defaultHidden: true,
      id: "version",
      label: "Version",
      render: (row) => row.proposalRevision,
      sortValue: (row) => row.proposalRevision,
    },
    {
      defaultHidden: true,
      id: "finalized-pdf",
      label: "Proposal Doc",
      maxWidth: 220,
      render: ({ finalizedPdf, id }) =>
        finalizedPdf ? (
          <FirstFileCell
            document
            name={finalizedPdf.fileName}
            onOpen={() => openFinalizedProposalPdf(String(id), getFinalizedPdfUrl)}
          />
        ) : null,
    },
    {
      defaultHidden: true,
      id: "working-files",
      label: "Working Files",
      maxWidth: 220,
      render: ({ attachmentCount = 0, attachments = [] }) => {
        const [file] = attachments;
        return file ? (
          <FirstFileCell
            name={file.fileName}
            onOpen={() => openQueryAttachment(file.id, getProposalAttachmentUrl, "proposal")}
            total={Math.max(attachmentCount, attachments.length)}
          />
        ) : null;
      },
    },
    {
      // A phone card already writes out what needs attention.
      defaultHidden: true,
      id: "attention",
      label: "Progress",
      maxWidth: 260,
      render: (row) => getProposalAttention(row).label,
      sortValue: (row) => getProposalAttention(row).label,
    },
    {
      id: "action",
      kind: "action",
      label: "Action",
      render: (row) => <ProposalRowMenu {...actions} row={row} />,
    },
  ];
}
