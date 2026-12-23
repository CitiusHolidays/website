"use client";

import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalSeatListRow, SeatViewProps } from "../portalViewTypes";
import { seatColumns } from "./ticketList/seatColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

function seatRowLabel(row: PortalSeatListRow) {
  return `seat ${row.seatNumber}`;
}

export function SeatView({
  rows,
  filtersActive = false,
  openModal,
  has,
  deleteItem,
  deleteSelected,
  removeSeatAllocation,
  removeManySeatAllocations,
}: SeatViewProps) {
  const { current, openRecord } = useRecordDrawer();
  const canManage = has(P.MANAGE_TICKETING);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "seat", removeManySeatAllocations, () => ({
      seatAllocationIds: ids,
    }));
    return true;
  };

  return (
    <SelectableDataTable<PortalSeatListRow>
      columns={seatColumns({ deleteItem, has, openModal, removeSeatAllocation })}
      columnsId="seat-allocation"
      compact
      empty="No stored seat allocations yet."
      entityLabel="seat"
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      onBulkDelete={canManage ? handleBulkDelete : undefined}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "seat" }, options)}
      openRowId={current?.kind === "seat" ? current.id : null}
      rowLabel={seatRowLabel}
      rows={rows}
      selectable={canManage}
    />
  );
}
