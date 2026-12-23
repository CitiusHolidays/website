"use client";

import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { moreRowsFrom } from "@/lib/portal/portalTanStackTableEquivalence";
import type {
  HotelRoomingViewProps,
  PortalBulkDeleteHandler,
  PortalDeleteHandler,
  PortalHotelListRow,
  PortalModalOpener,
  PortalPaginationSlice,
  PortalPermissionChecker,
} from "../portalViewTypes";
import { DeleteButton, EditButton } from "../portalWorkspaceListUi";
import { HOTEL_COLUMNS, hotelFormFields } from "./operationsColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

export interface HotelsViewProps {
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  openModal: PortalModalOpener;
  pagination?: PortalPaginationSlice;
  removeHotel: HotelRoomingViewProps["removeHotel"];
  removeManyHotels: (args: { hotelIds: string[] }) => Promise<{ deletedCount: number }>;
  rows: PortalHotelListRow[] | undefined;
}

function hotelRowLabel(row: PortalHotelListRow) {
  return row.name;
}

function HotelRowActions({
  deleteItem,
  openModal,
  removeHotel,
  row,
}: Pick<HotelsViewProps, "deleteItem" | "openModal" | "removeHotel"> & {
  row: PortalHotelListRow;
}) {
  const edit = () => openModal("hotel", hotelFormFields(row));
  const remove = () => {
    deleteItem(row.name, removeHotel, { hotelId: String(row.id) });
  };

  return (
    <QueryRowActions
      label={row.name}
      overflowActions={[
        <DeleteButton
          className="portal-danger-btn"
          key="delete"
          label={row.name}
          onClick={remove}
          type="button"
        />,
      ]}
      primaryAction={
        <EditButton aria-label={`Edit ${row.name}`} className="portal-small-btn" onClick={edit} />
      }
    />
  );
}

export function HotelsView({
  rows,
  filtersActive = false,
  openModal,
  pagination,
  has,
  deleteItem,
  deleteSelected,
  removeHotel,
  removeManyHotels,
}: HotelsViewProps) {
  const { current, openRecord } = useRecordDrawer();
  const canManage = has(P.MANAGE_OPERATIONS);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "hotel", removeManyHotels, () => ({ hotelIds: ids }));
    return true;
  };
  const actionColumn: PortalGridColumn<PortalHotelListRow> = {
    id: "action",
    kind: "action",
    label: "Action",
    render: (row) => (
      <HotelRowActions
        deleteItem={deleteItem}
        openModal={openModal}
        removeHotel={removeHotel}
        row={row}
      />
    ),
  };
  return (
    <SelectableDataTable<PortalHotelListRow>
      {...moreRowsFrom(pagination)}
      columns={canManage ? [...HOTEL_COLUMNS, actionColumn] : HOTEL_COLUMNS}
      columnsId="hotels"
      compact
      empty="No hotel records yet. Add a hotel property, or use Import Rooming for the passenger assignments on the Rooming tab."
      entityLabel="hotel"
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      onBulkDelete={canManage ? handleBulkDelete : undefined}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "hotel" }, options)}
      openRowId={current?.kind === "hotel" ? current.id : null}
      rowLabel={hotelRowLabel}
      rows={rows}
      selectable={canManage}
    />
  );
}
