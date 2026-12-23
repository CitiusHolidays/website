"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { PortalTabs } from "@/components/portal/PortalTabs";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import { resolveTabId } from "@/lib/portal/portalTabs";
import { HOTEL_ROOMING_TABS } from "../portalOperationsHelpers";
import type { HotelRoomingViewProps } from "../portalViewTypes";
import { HotelsView } from "./HotelsView";
import { RoomCountView } from "./RoomCountView";
import { RoomingListView } from "./RoomingListView";

export function HotelRoomingView({
  hotels,
  hotelsFiltered = false,
  hotelsPagination,
  roomingPagination,
  roomingRows,
  roomCountSummary,
  roomCountFiltered = false,
  roomCountPagination,
  filtersActive,
  openModal,
  has,
  deleteItem,
  deleteSelected,
  removeHotel,
  removeManyHotels,
  removeTraveller,
  removeManyTravellers,
  jobCards,
  loading = false,
  jobCardFilter,
  setJobCardFilter,
}: HotelRoomingViewProps) {
  useEffect(() => {
    if (!loading) {
      markPortalNavigationFirstContent(
        "hotels",
        hotels?.length || roomingRows?.length ? "row" : "empty"
      );
    }
  }, [hotels, loading, roomingRows]);

  const router = useRouter();
  const searchParams = useSearchParams();
  const tabIds = HOTEL_ROOMING_TABS.map((item) => item.id);
  const tab = resolveTabId(tabIds, searchParams.get("tab"), "room-count");

  const setTab = (nextTab: string) => {
    // The address bar already holds a search committed by this same click; useSearchParams lags it.
    const params = new URLSearchParams(window.location.search);
    params.set("tab", nextTab);
    router.replace(`${window.location.pathname}?${params.toString()}`, { scroll: false });
  };

  return (
    <section>
      <PortalTabs
        ariaLabel="Hotel and rooming tabs"
        items={HOTEL_ROOMING_TABS}
        onValueChange={setTab}
        value={tab}
      >
        {tab === "hotels" ? (
          <HotelsView
            deleteItem={deleteItem}
            deleteSelected={deleteSelected}
            filtersActive={hotelsFiltered}
            has={has}
            openModal={openModal}
            pagination={hotelsPagination}
            removeHotel={removeHotel}
            removeManyHotels={removeManyHotels}
            rows={hotels}
          />
        ) : null}

        {tab === "rooming" ? (
          <RoomingListView
            deleteItem={deleteItem}
            deleteSelected={deleteSelected}
            filtersActive={filtersActive}
            has={has}
            pagination={roomingPagination}
            removeManyTravellers={removeManyTravellers}
            removeTraveller={removeTraveller}
            rows={roomingRows}
          />
        ) : null}

        {tab === "room-count" ? (
          <RoomCountView
            filtersActive={roomCountFiltered}
            jobCardFilter={jobCardFilter}
            jobCards={jobCards}
            pagination={roomCountPagination}
            setJobCardFilter={setJobCardFilter}
            summary={roomCountSummary}
          />
        ) : null}
      </PortalTabs>
    </section>
  );
}
