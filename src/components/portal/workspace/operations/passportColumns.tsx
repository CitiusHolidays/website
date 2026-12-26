import { PASSPORT_CHECKS, shownPassportCheck } from "@/lib/portal/passportCheck";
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

/**
 * Where the staff check of the details stands, for people who may open the passport. The list puts it
 * after the scan's own status.
 */
export const PASSPORT_CHECK_COLUMN: PortalGridColumn<PortalPassportTravellerRow> = {
  id: "passport-check",
  kind: "status",
  label: "Details Check",
  render: (row) => {
    const status = shownPassportCheck(row);
    return status ? (
      <Badge label={PASSPORT_CHECKS[status].label} tone={PASSPORT_CHECKS[status].tone} />
    ) : null;
  },
  sortValue: (row) => {
    const status = shownPassportCheck(row);
    return status ? PASSPORT_CHECKS[status].label : "";
  },
};
