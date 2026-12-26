import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { PortalPassportTravellerRow } from "../portalViewTypes";
import { Badge } from "../portalWorkspaceListUi";

/**
 * Where the scan stands. Pending waits for the traveller, so it is not amber. Whether a scan is on file
 * shows in the row's action.
 */
function PassportScanStatus({ row }: { row: PortalPassportTravellerRow }) {
  return (
    <Badge
      label={String(row.passportStatus || "Pending")}
      tone={row.passportStatus === "Received" ? "green" : "gray"}
    />
  );
}

/** The passport list's facts; the open record shows the same ones. */
export const PASSPORT_COLUMNS: PortalGridColumn<PortalPassportTravellerRow>[] = [
  {
    id: "traveller",
    kind: "identity",
    label: "Traveller",
    maxWidth: 220,
    render: (row) => (
      <span className="block font-medium md:truncate" title={row.fullName}>
        {row.fullName}
      </span>
    ),
    sortValue: (row) => row.fullName,
  },
  {
    id: "job-code",
    label: "Job Card",
    render: (row) => row.jobCode,
    sortValue: (row) => row.jobCode,
  },
  {
    hideable: true,
    id: "client",
    label: "Client",
    maxWidth: 240,
    render: (row) => row.clientName || null,
    sortValue: (row) => row.clientName || "",
  },
  {
    id: "passport-scan-status",
    kind: "status",
    label: "Passport Scan Status",
    render: (row) => <PassportScanStatus row={row} />,
    sortValue: (row) => row.passportStatus || "Pending",
  },
  {
    defaultHidden: true,
    id: "travel-batch",
    label: "Travel in Series",
    maxWidth: 200,
    render: (row) => row.travelBatchReference || row.travelBatchCode || null,
    sortValue: (row) => row.travelBatchReference || row.travelBatchCode || "",
  },
];
