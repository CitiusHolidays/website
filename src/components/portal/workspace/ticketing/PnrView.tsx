"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { PortalTabs } from "@/components/portal/PortalTabs";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { resolveTabId } from "@/lib/portal/portalTabs";
import { moreRowsFrom } from "@/lib/portal/portalTanStackTableEquivalence";
import type { PnrViewProps, PortalPnrListRow } from "../portalViewTypes";
import { FlightSchedule } from "./flightSchedule/FlightSchedule";
import { pnrColumns } from "./ticketList/pnrColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;
const TABS = [
  { id: "schedule", label: "Schedule" },
  { id: "pnrs", label: "PNRs" },
] as const;
const TAB_IDS = TABS.map((item) => item.id);

function pnrRowLabel(row: PortalPnrListRow) {
  return row.pnrCode;
}

export function PnrView({
  allPnrs,
  rows,
  filtersActive = false,
  itinerary,
  openModal,
  pnrPagination,
  has,
  deleteItem,
  deleteSelected,
  removePnr,
  removeManyPnrs,
  scheduleFiltered = filtersActive,
  search = "",
  status = "",
}: PnrViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = resolveTabId(TAB_IDS, searchParams.get("tab"), "schedule");
  const setTab = (nextTab: string) => {
    // The address bar already holds a search committed by this same click; useSearchParams lags it.
    const params = new URLSearchParams(window.location.search);
    params.set("tab", nextTab);
    router.replace(`${window.location.pathname}?${params.toString()}`, { scroll: false });
  };
  const { current, openRecord } = useRecordDrawer();
  const canManage = has(P.MANAGE_TICKETING);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "PNR", removeManyPnrs, () => ({ pnrIds: ids }));
    return true;
  };

  return (
    <PortalTabs
      ariaLabel="Flights and PNRs"
      items={TABS}
      onValueChange={setTab}
      panelClassName="mt-4 grid-cols-[minmax(0,1fr)]"
      value={tab}
    >
      {tab === "schedule" ? (
        <FlightSchedule
          filtersActive={scheduleFiltered}
          groups={itinerary}
          pnrs={allPnrs ?? []}
          search={search}
          status={status}
        />
      ) : (
        <SelectableDataTable<PortalPnrListRow>
          {...moreRowsFrom(pnrPagination)}
          columns={pnrColumns({ deleteItem, has, openModal, removePnr })}
          columnsId="pnrs"
          compact
          empty="No PNRs yet."
          entityLabel="PNR"
          filtersActive={filtersActive}
          loadingRows={LOADING_ROWS}
          onBulkDelete={canManage ? handleBulkDelete : undefined}
          onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "pnr" }, options)}
          openRowId={current?.kind === "pnr" ? current.id : null}
          rowLabel={pnrRowLabel}
          rows={rows}
          selectable={canManage}
        />
      )}
    </PortalTabs>
  );
}
