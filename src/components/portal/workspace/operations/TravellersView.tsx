"use client";

import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { passportRowAttention } from "../portalOperationsHelpers";
import type { PortalTravellerListRow, TravellersViewProps } from "../portalViewTypes";
import { TravellerCounts } from "./travellerList/TravellerCounts";
import { travellerColumns } from "./travellerList/travellerColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

function travellerRowLabel(row: PortalTravellerListRow) {
  return row.fullName;
}

export function TravellersView({
  countRows,
  deleteItem,
  deleteSelected,
  filtersActive = false,
  has,
  jobCardFilter,
  jobCards,
  openModal,
  removeManyTravellers,
  removeTraveller,
  rows,
  setJobCardFilter,
}: TravellersViewProps) {
  const { current, openRecord } = useRecordDrawer();
  const canManage = has(P.MANAGE_TRAVELLERS);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "traveller", removeManyTravellers, () => ({
      travellerIds: ids,
    }));
    return true;
  };
  return (
    <div className="space-y-4">
      <TravellerCounts
        jobCardFilter={jobCardFilter}
        jobCards={jobCards}
        rows={countRows}
        setJobCardFilter={setJobCardFilter}
      />
      <SelectableDataTable<PortalTravellerListRow>
        columns={travellerColumns({ deleteItem, has, jobCards, openModal, removeTraveller })}
        columnsId="travellers"
        compact
        empty="No travellers yet."
        entityLabel="traveller"
        filtersActive={filtersActive}
        loadingRows={LOADING_ROWS}
        onBulkDelete={canManage ? handleBulkDelete : undefined}
        onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "traveller" }, options)}
        openRowId={current?.kind === "traveller" ? current.id : null}
        rowAttention={passportRowAttention}
        rowLabel={travellerRowLabel}
        rows={rows}
        selectable={canManage}
      />
    </div>
  );
}
