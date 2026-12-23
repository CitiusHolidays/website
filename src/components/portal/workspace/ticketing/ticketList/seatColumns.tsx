import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { PortalSeatListRow, SeatViewProps } from "../../portalViewTypes";
import { StatusBadge } from "../../portalWorkspaceListUi";
import { Missing } from "../../queryList/QueryCells";
import { SeatRowMenu } from "./SeatRowMenu";

type SeatColumn = PortalGridColumn<PortalSeatListRow>;

export function seatColumns({
  deleteItem,
  has,
  openModal,
  removeSeatAllocation,
}: Pick<SeatViewProps, "deleteItem" | "has" | "openModal" | "removeSeatAllocation">): SeatColumn[] {
  return [
    {
      id: "seat",
      kind: "identity",
      label: "Seat",
      render: (row) => <span className="font-medium tabular-nums">{row.seatNumber}</span>,
      sortValue: (row) => row.seatNumber,
    },
    {
      id: "traveller",
      label: "Traveller",
      maxWidth: 240,
      render: (row) => row.travellerName || <Missing>Unassigned</Missing>,
      sortValue: (row) => row.travellerName || "",
    },
    {
      id: "job",
      label: "Job Card",
      render: (row) => row.jobCode || null,
      sortValue: (row) => row.jobCode || "",
    },
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => <StatusBadge domain="seat" status={row.status} />,
      sortValue: (row) => row.status || "",
    },
    {
      hideable: true,
      id: "notes",
      label: "Notes",
      maxWidth: 280,
      render: (row) => row.notes || null,
    },
    ...(has(P.MANAGE_TICKETING)
      ? [
          {
            id: "action",
            kind: "action",
            label: "Action",
            render: (row) => (
              <SeatRowMenu
                deleteItem={deleteItem}
                openModal={openModal}
                removeSeatAllocation={removeSeatAllocation}
                row={row}
              />
            ),
          } satisfies SeatColumn,
        ]
      : []),
  ];
}
