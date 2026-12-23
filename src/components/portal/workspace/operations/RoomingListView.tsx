"use client";

import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { moreRowsFrom } from "@/lib/portal/portalTanStackTableEquivalence";
import { deleteTravellerMessage } from "../portalOperationsHelpers";
import type {
  HotelRoomingViewProps,
  PortalBulkDeleteHandler,
  PortalDeleteHandler,
  PortalPaginationSlice,
  PortalPermissionChecker,
  PortalTravellerListRow,
} from "../portalViewTypes";
import { DeleteTravellerButton } from "./DeleteTravellerButton";
import { ROOMING_COLUMNS } from "./operationsColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

export interface RoomingListViewProps {
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  pagination?: PortalPaginationSlice;
  removeManyTravellers: (args: { travellerIds: string[] }) => Promise<{ deletedCount: number }>;
  removeTraveller: HotelRoomingViewProps["removeTraveller"];
  rows: PortalTravellerListRow[] | undefined;
}

function roomingRowLabel(row: PortalTravellerListRow) {
  return row.fullName;
}

function RoomingRowActions({
  deleteItem,
  removeTraveller,
  row,
}: Pick<RoomingListViewProps, "deleteItem" | "removeTraveller"> & {
  row: PortalTravellerListRow;
}) {
  const remove = () => {
    deleteItem(
      row.fullName,
      removeTraveller,
      { travellerId: String(row.id) },
      { confirmMessage: deleteTravellerMessage(row.fullName, "rooming entry") }
    );
  };
  return (
    <QueryRowActions
      label={row.fullName}
      overflowActions={[
        <DeleteTravellerButton
          className="portal-danger-btn"
          fullName={row.fullName}
          key="delete"
          onClick={remove}
          type="button"
        />,
      ]}
    />
  );
}

export function RoomingListView({
  rows,
  filtersActive = false,
  pagination,
  has,
  deleteItem,
  deleteSelected,
  removeTraveller,
  removeManyTravellers,
}: RoomingListViewProps) {
  const { current, openRecord } = useRecordDrawer();
  const canManage = has(P.MANAGE_TRAVELLERS);
  // The rows are travellers, so the count and the confirmation name travellers.
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "traveller", removeManyTravellers, () => ({
      travellerIds: ids,
    }));
    return true;
  };
  const actionColumn: PortalGridColumn<PortalTravellerListRow> = {
    id: "action",
    kind: "action",
    label: "Action",
    render: (row) => (
      <RoomingRowActions deleteItem={deleteItem} removeTraveller={removeTraveller} row={row} />
    ),
  };
  return (
    <SelectableDataTable<PortalTravellerListRow>
      {...moreRowsFrom(pagination)}
      columns={canManage ? [...ROOMING_COLUMNS, actionColumn] : ROOMING_COLUMNS}
      columnsId="rooming"
      compact
      empty="No rooming assignments yet. Import traveller master or rooming spreadsheet for this job card."
      entityLabel="traveller"
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      onBulkDelete={canManage ? handleBulkDelete : undefined}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "rooming" }, options)}
      openRowId={current?.kind === "rooming" ? current.id : null}
      rowLabel={roomingRowLabel}
      rows={rows}
      selectable={canManage}
    />
  );
}
