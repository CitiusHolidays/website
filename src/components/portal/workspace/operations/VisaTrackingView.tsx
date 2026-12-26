"use client";

import { useEffect } from "react";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { PortalVisaListRow, VisaTrackingViewProps } from "../portalViewTypes";
import { DeleteButton, EditButton } from "../portalWorkspaceListUi";
import { VISA_COLUMNS, visaFormFields } from "./operationsColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

function visaRowLabel(row: PortalVisaListRow) {
  return row.travellerName;
}

function VisaRowActions({
  deleteItem,
  openModal,
  removeVisa,
  row,
}: Pick<VisaTrackingViewProps, "deleteItem" | "openModal" | "removeVisa"> & {
  row: PortalVisaListRow;
}) {
  const label = `${row.travellerName} visa`;
  const edit = () => openModal("visa", visaFormFields(row));
  const remove = () => {
    deleteItem(label, removeVisa, { visaRecordId: String(row.id) });
  };
  return (
    <QueryRowActions
      label={label}
      overflowActions={[
        <DeleteButton
          className="portal-danger-btn"
          key="delete"
          label={label}
          onClick={remove}
          type="button"
        />,
      ]}
      primaryAction={
        <EditButton aria-label={`Edit ${label}`} className="portal-small-btn" onClick={edit} />
      }
    />
  );
}

export function VisaTrackingView({
  rows,
  openModal,
  has,
  deleteItem,
  deleteSelected,
  removeVisa,
  removeManyVisas,
  filtersActive = false,
  loading = false,
}: VisaTrackingViewProps) {
  useEffect(() => {
    if (!loading) {
      markPortalNavigationFirstContent("visa", rows?.length ? "row" : "empty");
    }
  }, [loading, rows]);

  const { current, openRecord } = useRecordDrawer();
  const canManage = has(P.MANAGE_VISA);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "visa record", removeManyVisas, () => ({
      visaRecordIds: ids,
    }));
    return true;
  };
  const actionColumn: PortalGridColumn<PortalVisaListRow> = {
    id: "action",
    kind: "action",
    label: "Action",
    render: (row) => (
      <VisaRowActions
        deleteItem={deleteItem}
        openModal={openModal}
        removeVisa={removeVisa}
        row={row}
      />
    ),
  };
  return (
    <SelectableDataTable<PortalVisaListRow>
      columns={canManage ? [...VISA_COLUMNS, actionColumn] : VISA_COLUMNS}
      columnsId="visa"
      compact
      empty="No visa records yet."
      entityLabel="visa record"
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      onBulkDelete={canManage ? handleBulkDelete : undefined}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "visa" }, options)}
      openRowId={current?.kind === "visa" ? current.id : null}
      rowLabel={visaRowLabel}
      rows={rows}
      selectable={canManage}
    />
  );
}
