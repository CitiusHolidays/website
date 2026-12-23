import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { PnrViewProps, PortalPnrListRow } from "../../portalViewTypes";
import { PnrCode } from "./PnrCode";
import { PnrRowMenu } from "./PnrRowMenu";

type PnrColumn = PortalGridColumn<PortalPnrListRow>;

export function pnrColumns({
  deleteItem,
  has,
  openModal,
  removePnr,
}: Pick<PnrViewProps, "deleteItem" | "has" | "openModal" | "removePnr">): PnrColumn[] {
  return [
    {
      id: "pnr",
      kind: "identity",
      label: "PNR",
      render: (row) => (
        <span className="font-medium">
          <PnrCode code={row.pnrCode} />
        </span>
      ),
      sortValue: (row) => row.pnrCode,
    },
    {
      id: "job",
      label: "Job Card",
      render: (row) => row.jobCode || null,
      sortValue: (row) => row.jobCode || "",
    },
    {
      id: "client",
      label: "Client",
      maxWidth: 172,
      render: (row) => row.clientName || null,
      sortValue: (row) => row.clientName || "",
    },
    {
      hideable: true,
      id: "airline",
      label: "Airline",
      maxWidth: 136,
      render: (row) => row.airline || null,
      sortValue: (row) => row.airline || "",
    },
    {
      hideable: true,
      id: "route",
      label: "Route",
      maxWidth: 140,
      render: (row) => row.route || null,
      sortValue: (row) => row.route || "",
    },
    {
      hideable: true,
      id: "fare",
      label: "Fare",
      render: (row) => row.fareType || null,
      sortValue: (row) => row.fareType || "",
    },
    {
      align: "right",
      hideable: true,
      id: "seats",
      label: "Seats issued",
      render: (row) => `${row.issuedSeats ?? 0}/${row.totalSeats ?? 0}`,
      sortValue: (row) => row.issuedSeats ?? 0,
    },
    {
      defaultHidden: true,
      id: "status",
      label: "Status",
      render: (row) => row.status || null,
      sortValue: (row) => row.status || "",
    },
    ...(has(P.MANAGE_TICKETING)
      ? [
          {
            id: "action",
            kind: "action",
            label: "Action",
            render: (row) => (
              <PnrRowMenu
                deleteItem={deleteItem}
                openModal={openModal}
                removePnr={removePnr}
                row={row}
              />
            ),
          } satisfies PnrColumn,
        ]
      : []),
  ];
}
