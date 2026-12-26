import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { Missing } from "../queryList/QueryCells";
import { formatReceived, type InboundLead } from "./inboundLeadPresentation";

export type InboundLeadRow = InboundLead & { id: string };

export const inboundLeadLabel = (row: InboundLeadRow) => row.clientName;

export const INBOUND_LEAD_COLUMNS: PortalGridColumn<InboundLeadRow>[] = [
  {
    cellClassName: "font-medium",
    id: "lead",
    kind: "identity",
    label: "Lead",
    maxWidth: 172,
    render: (row) => row.clientName,
    sortValue: (row) => row.clientName,
  },
  {
    hideable: true,
    id: "destination",
    label: "Destination",
    render: (row) => row.destination || <Missing>Destination TBD</Missing>,
    sortValue: (row) => row.destination,
    width: 112,
  },
  {
    hideable: true,
    id: "source",
    label: "Source",
    render: (row) => row.source,
    sortValue: (row) => row.source,
    width: 84,
  },
  {
    cellClassName: "tabular-nums",
    hideable: true,
    id: "received",
    label: "Received",
    render: (row) => formatReceived(row.createdAt),
    sortValue: (row) => row.createdAt,
  },
  {
    defaultHidden: true,
    id: "contact",
    label: "Contact",
    maxWidth: 220,
    render: (row) =>
      row.contactEmail || row.contactMobile || <Missing>No contact supplied</Missing>,
    sortValue: (row) => row.contactEmail || row.contactMobile,
  },
];
